/**
 * Authentication & Admin API Routes (v3.0 Multi-user)
 */

import { Router, Request, Response } from 'express';
import {
  isSetupRequired,
  createUser,
  authenticateUser,
  createSession,
  revokeSession,
  listUsers,
  setUserStatus,
  resetPassword,
  getUserById,
  verifyPassword,
  hashPassword,
} from '../services/auth-service';
import { claimLegacyData, getDatabase } from '../db/database';
import {
  requireAuth,
  requireAdmin,
  SESSION_COOKIE_NAME,
  checkLoginRateLimit,
  recordFailedLogin,
  resetLoginAttempts,
  extractToken,
} from '../middleware/auth';

const router = Router();

/** Helper to set HttpOnly, SameSite session cookie */
function setSessionCookie(res: Response, token: string): void {
  // 7 days expiration
  const maxAgeMs = 7 * 24 * 60 * 60 * 1000;
  res.cookie(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: false, // Local environment over HTTP
    maxAge: maxAgeMs,
    path: '/',
  });
}

/** Helper to clear session cookie */
function clearSessionCookie(res: Response): void {
  res.clearCookie(SESSION_COOKIE_NAME, {
    httpOnly: true,
    sameSite: 'lax',
    secure: false,
    path: '/',
  });
}

/**
 * GET /api/auth/setup-status
 * Checks if first admin registration is needed.
 */
router.get('/setup-status', (_req: Request, res: Response) => {
  return res.json({
    setupRequired: isSetupRequired(),
  });
});

/**
 * POST /api/auth/register-first-admin
 * Register initial administrator and claim all legacy (user_id IS NULL) data.
 */
router.post('/register-first-admin', (req: Request, res: Response) => {
  try {
    if (!isSetupRequired()) {
      return res.status(400).json({ error: '系统已完成初始化，不能重复注册首位管理员' });
    }

    const { username, password } = req.body || {};
    const adminUser = createUser(username, password, 'admin');

    // Claim legacy data in a transaction
    const db = getDatabase();
    const claimedCounts = claimLegacyData(db, adminUser.id);
    console.log('[auth] Claimed legacy data for first admin:', adminUser.id, claimedCounts);

    const token = createSession(adminUser.id);
    setSessionCookie(res, token);

    return res.status(201).json({
      user: adminUser,
      token,
      claimedCounts,
    });
  } catch (error: any) {
    return res.status(400).json({ error: error.message || '注册失败' });
  }
});

/**
 * POST /api/auth/login
 * User login.
 */
router.post('/login', (req: Request, res: Response) => {
  const ip = req.ip || req.socket.remoteAddress || '127.0.0.1';

  if (!checkLoginRateLimit(ip)) {
    return res.status(429).json({ error: '登录尝试次数过多，请 5 分钟后再试' });
  }

  try {
    const { username, password } = req.body || {};
    if (!username || !password) {
      return res.status(400).json({ error: '请提供用户名和密码' });
    }

    const user = authenticateUser(username, password);
    if (!user) {
      recordFailedLogin(ip);
      return res.status(401).json({ error: '用户名或密码错误，或账号已被停用' });
    }

    resetLoginAttempts(ip);
    const token = createSession(user.id);
    setSessionCookie(res, token);

    return res.json({
      user,
      token,
    });
  } catch (error: any) {
    return res.status(500).json({ error: '登录服务异常: ' + (error.message || '未知错误') });
  }
});

/**
 * POST /api/auth/logout
 * User logout.
 */
router.post('/logout', (req: Request, res: Response) => {
  const token = extractToken(req);
  if (token) {
    revokeSession(token);
  }
  clearSessionCookie(res);
  return res.json({ success: true });
});

/**
 * GET /api/auth/me
 * Get currently authenticated user context.
 */
router.get('/me', (req: Request, res: Response) => {
  if (isSetupRequired()) {
    return res.json({ setupRequired: true, user: null });
  }
  if (!req.user) {
    return res.status(401).json({ setupRequired: false, user: null });
  }
  return res.json({ setupRequired: false, user: req.user });
});

/**
 * PUT /api/auth/change-password
 * Change password for current logged-in user.
 */
router.put('/change-password', requireAuth, (req: Request, res: Response) => {
  try {
    const userId = req.user!.id;
    const { oldPassword, newPassword } = req.body || {};

    if (!oldPassword || !newPassword) {
      return res.status(400).json({ error: '请提供旧密码和新密码' });
    }

    const db = getDatabase();
    const row = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(userId) as any;
    if (!row || !verifyPassword(oldPassword, row.password_hash)) {
      return res.status(400).json({ error: '原密码错误' });
    }

    resetPassword(userId, newPassword);

    // Re-issue a new session cookie for convenience
    const newToken = createSession(userId);
    setSessionCookie(res, newToken);

    return res.json({ success: true, message: '密码修改成功' });
  } catch (error: any) {
    return res.status(400).json({ error: error.message || '修改密码失败' });
  }
});

// ─── ADMIN USER MANAGEMENT ROUTES ───────────────────────────────────────────

/**
 * GET /api/admin/users
 * List all users.
 */
router.get('/admin/users', requireAuth, requireAdmin, (_req: Request, res: Response) => {
  try {
    const users = listUsers();
    return res.json(users);
  } catch (error: any) {
    return res.status(500).json({ error: '获取用户列表失败' });
  }
});

/**
 * POST /api/admin/users
 * Create a new user member/admin.
 */
router.post('/admin/users', requireAuth, requireAdmin, (req: Request, res: Response) => {
  try {
    const { username, password, role } = req.body || {};
    const newUser = createUser(username, password, role === 'admin' ? 'admin' : 'member');
    return res.status(201).json(newUser);
  } catch (error: any) {
    return res.status(400).json({ error: error.message || '创建用户失败' });
  }
});

/**
 * PUT /api/admin/users/:id/status
 * Toggle user status between active and disabled.
 */
router.put(
  '/admin/users/:id/status',
  requireAuth,
  requireAdmin,
  (req: Request, res: Response) => {
    try {
      const targetUserId = req.params.id as string;
      const { status } = req.body || {};

      if (status !== 'active' && status !== 'disabled') {
        return res.status(400).json({ error: '状态必须为 active 或 disabled' });
      }

      // Prevent admin from disabling self
      if (targetUserId === req.user!.id && status === 'disabled') {
        return res.status(400).json({ error: '不能停用自己的管理员账号' });
      }

      const updated = setUserStatus(targetUserId, status);
      return res.json(updated);
    } catch (error: any) {
      return res.status(400).json({ error: error.message || '修改状态失败' });
    }
  }
);

/**
 * PUT /api/admin/users/:id/reset-password
 * Admin resets target user's password.
 */
router.put(
  '/admin/users/:id/reset-password',
  requireAuth,
  requireAdmin,
  (req: Request, res: Response) => {
    try {
      const targetUserId = req.params.id as string;
      const { newPassword } = req.body || {};

      if (!newPassword || newPassword.length < 6) {
        return res.status(400).json({ error: '新密码至少需要 6 个字符' });
      }

      resetPassword(targetUserId, newPassword);
      return res.json({ success: true, message: '重置密码成功' });
    } catch (error: any) {
      return res.status(400).json({ error: error.message || '重置密码失败' });
    }
  }
);

export default router;
