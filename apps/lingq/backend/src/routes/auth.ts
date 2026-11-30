/**
 * Authentication & Admin API Routes (v3.0 Multi-user)
 */

import { log } from '../logging';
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
  CredentialError,
  updateOwnAdminCredentials,
} from '../services/auth-service';
import { claimLegacyData, getDatabase } from '../db/database';
import {
  requireSession,
  requireAdmin,
  checkLoginRateLimit,
  recordFailedLogin,
  resetLoginAttempts,
  extractToken,
  legacySessionToken,
} from '../middleware/auth';
import oauthRouter from './oauth';
import localScanRouter from './local-scan';
import { clearSessionCookie, setSessionCookie } from './auth-cookie';

const router = Router();

router.use('/oauth', oauthRouter);
router.use('/local-scan', localScanRouter);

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
    const { username, password } = req.body || {};
    const db = getDatabase();
    const { adminUser, claimedCounts, token } = db.transaction(() => {
      if (!isSetupRequired()) {
        throw new Error('系统已完成初始化，不能重复注册首位管理员');
      }
      const adminUser = createUser(username, password, 'admin');
      const claimedCounts = claimLegacyData(db, adminUser.id);
      return { adminUser, claimedCounts, token: createSession(adminUser.id) };
    }).immediate();
    log.info('OPERATION_COMPLETED', { operation: 'legacy-data-claim' });
    setSessionCookie(res, token);

    return res.status(201).json({
      user: adminUser,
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
  // Revoke an older platform session without clearing another local app's cookie.
  const legacy = legacySessionToken(req);
  if (legacy && legacy !== token) revokeSession(legacy);
  clearSessionCookie(res);
  return res.json({ success: true });
});

/**
 * GET /api/auth/me
 * Get currently authenticated user context.
 */
router.get('/me', (req: Request, res: Response) => {
  const setupRequired = isSetupRequired();
  if (!req.user) {
    return res.status(setupRequired ? 200 : 401).json({ setupRequired, user: null });
  }
  return res.json({
    setupRequired,
    user: getUserById(req.user.id) || req.user,
  });
});

/**
 * PUT /api/auth/change-password
 * Change password for current logged-in user.
 */
router.put('/change-password', requireSession, (req: Request, res: Response) => {
  try {
    const userId = req.user!.id;
    const { oldPassword, newPassword } = req.body || {};

    if (!newPassword) {
      return res.status(400).json({ error: '请提供新密码' });
    }

    const db = getDatabase();
    const row = db.prepare(
      'SELECT password_hash, password_enabled FROM users WHERE id = ?'
    ).get(userId) as { password_hash: string; password_enabled: number } | undefined;
    if (!row) {
      return res.status(404).json({ error: '用户不存在' });
    }
    if (
      row.password_enabled === 1
      && (!oldPassword || !verifyPassword(oldPassword, row.password_hash))
    ) {
      return res.status(400).json({ error: '原密码错误' });
    }

    const wasPasswordEnabled = row.password_enabled === 1;
    resetPassword(userId, newPassword);

    // Re-issue a new session cookie for convenience
    const newToken = createSession(userId);
    setSessionCookie(res, newToken);

    return res.json({
      success: true,
      message: wasPasswordEnabled ? '密码修改成功' : '登录密码设置成功',
    });
  } catch (error: any) {
    return res.status(400).json({ error: error.message || '修改密码失败' });
  }
});

router.patch('/account/credentials', requireSession, requireAdmin, (req: Request, res: Response) => {
  const body = req.body;
  if (!body || typeof body !== 'object' || Array.isArray(body) ||
      Object.keys(body).some(key => !['username', 'currentPassword', 'newPassword'].includes(key))) {
    return res.status(400).json({ error: '账号修改参数无效' });
  }
  try {
    const { user, token } = updateOwnAdminCredentials(
      extractToken(req) || '', body.username, body.currentPassword, body.newPassword
    );
    setSessionCookie(res, token);
    return res.json({ user });
  } catch (error) {
    if (error instanceof CredentialError) return res.status(error.status).json({ error: error.message });
    return res.status(500).json({ error: '修改账号失败' });
  }
});

// ─── ADMIN USER MANAGEMENT ROUTES ───────────────────────────────────────────

/**
 * GET /api/admin/users
 * List all users.
 */
router.get('/admin/users', requireSession, requireAdmin, (_req: Request, res: Response) => {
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
router.post('/admin/users', requireSession, requireAdmin, (req: Request, res: Response) => {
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
  requireSession,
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
  requireSession,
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
