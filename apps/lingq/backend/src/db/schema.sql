-- LingQ Language Learner Database Schema

-- 用户表（v3.0 多用户）
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  password_enabled INTEGER NOT NULL DEFAULT 1 CHECK (password_enabled IN (0, 1)),
  role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('admin', 'member')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 会话表（token 只存 SHA256 摘要，明文只出现在 HttpOnly Cookie 中）
CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  expires_at TEXT NOT NULL,
  revoked_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

-- A browser profile can only resume the dedicated member created for its device cookie.
CREATE TABLE IF NOT EXISTS local_scan_devices (
  device_hash TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE
);

-- 外部登录身份。不同 provider/subject 始终映射到不同本地账号，不按邮箱自动合并。
CREATE TABLE IF NOT EXISTS external_identities (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider TEXT NOT NULL CHECK (provider IN ('google', 'wechat')),
  provider_subject TEXT NOT NULL,
  email TEXT,
  display_name TEXT,
  avatar_url TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(provider, provider_subject)
);
CREATE INDEX IF NOT EXISTS idx_external_identities_user
  ON external_identities(user_id);

-- OAuth 扫码/系统浏览器授权尝试。轮询密钥与 state 只保存 SHA-256 摘要。
CREATE TABLE IF NOT EXISTS oauth_login_attempts (
  id TEXT PRIMARY KEY,
  provider TEXT NOT NULL CHECK (provider IN ('google', 'wechat')),
  poll_token_hash TEXT NOT NULL,
  state_hash TEXT NOT NULL UNIQUE,
  pkce_verifier TEXT,
  redirect_uri TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'approved', 'failed', 'expired', 'consumed')),
  user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  error_code TEXT,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  completed_at TEXT,
  consumed_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_oauth_attempts_expiry
  ON oauth_login_attempts(status, expires_at);

-- 课程表
CREATE TABLE IF NOT EXISTS lessons (
  id TEXT PRIMARY KEY,
  user_id TEXT,
  title TEXT NOT NULL,
  language TEXT NOT NULL,
  content TEXT NOT NULL,
  imported_at TEXT NOT NULL DEFAULT (datetime('now')),
  source_kind TEXT CHECK (source_kind IN ('manual', 'file', 'web', 'html', 'ai', 'unknown')),
  cefr_level TEXT CHECK (cefr_level IN ('A1', 'A2', 'B1', 'B2', 'C1', 'C2', 'unknown')),
  last_read_at TEXT,
  folder_id TEXT
);

-- 文件夹（阅读器课程整理）：一课属一个文件夹，COALESCE(user_id,'') 隔离
CREATE TABLE IF NOT EXISTS folders (
  id TEXT PRIMARY KEY,
  user_id TEXT,
  name TEXT NOT NULL,
  position INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_folders_user ON folders(COALESCE(user_id, ''), position, created_at);

-- 分词结果表
CREATE TABLE IF NOT EXISTS lesson_tokens (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  lesson_id TEXT NOT NULL REFERENCES lessons(id) ON DELETE CASCADE,
  text TEXT NOT NULL,
  position INTEGER NOT NULL,
  sentence_index INTEGER NOT NULL,
  reading TEXT,
  part_of_speech TEXT,
  base_form TEXT
);

-- UNIQUE(text, language) 约束已迁移为由代码在 migration 中创建的
-- idx_words_unique(user_id, text, language),见 database.ts

-- 词汇表（按用户隔离的词汇库，跨文章共享）
CREATE TABLE IF NOT EXISTS words (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT,
  text TEXT NOT NULL,
  language TEXT NOT NULL,
  level INTEGER NOT NULL DEFAULT 1,
  fluency_stage TEXT NOT NULL DEFAULT 'blind' CHECK (fluency_stage IN ('blind', 'recognizable', 'fluent', 'active')),
  silent_exposures INTEGER NOT NULL DEFAULT 0,
  last_silent_lesson_id TEXT,
  lookup_count INTEGER NOT NULL DEFAULT 0,
  seed_priority REAL NOT NULL DEFAULT 0,
  seed_context TEXT,
  seed_lesson_id TEXT,
  seed_state TEXT,
  seed_carried_at TEXT,
  seed_met_count INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 词友记（seed companion journal，PRD §8.2）：带走时落 'carrying'，收服时转 'captured'
CREATE TABLE IF NOT EXISTS seed_journal (
  id TEXT PRIMARY KEY,
  user_id TEXT,
  word TEXT NOT NULL,
  language TEXT NOT NULL,
  origin_lesson_id TEXT NOT NULL,
  origin_sentence TEXT,
  carried_at TEXT NOT NULL,
  reunion_lesson_id TEXT,
  reunion_at TEXT,
  captured_at TEXT,
  reunion_count INTEGER NOT NULL DEFAULT 0,
  state TEXT NOT NULL DEFAULT 'carrying'
);
CREATE INDEX IF NOT EXISTS idx_seed_journal_user ON seed_journal(COALESCE(user_id, ''), language, carried_at DESC);

-- 啊哈事件流（aha events，PRD §8.3）：指标与重逢序列推导的唯一事件源
CREATE TABLE IF NOT EXISTS aha_events (
  id TEXT PRIMARY KEY,
  user_id TEXT,
  word TEXT NOT NULL,
  language TEXT NOT NULL,
  lesson_id TEXT NOT NULL,
  page_index INTEGER NOT NULL,
  reunion_count INTEGER NOT NULL,
  channel TEXT NOT NULL,           -- 'toast' | 'silent'
  fired_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_aha_events_user_time ON aha_events(COALESCE(user_id, ''), fired_at DESC);

-- 词汇释义表
CREATE TABLE IF NOT EXISTS word_definitions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT,
  word_text TEXT NOT NULL,
  language TEXT NOT NULL,
  definition TEXT NOT NULL,
  is_immersion INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 上下文例句表
CREATE TABLE IF NOT EXISTS word_contexts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT,
  word_text TEXT NOT NULL,
  language TEXT NOT NULL,
  lesson_id TEXT NOT NULL REFERENCES lessons(id) ON DELETE CASCADE,
  sentence TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 复习记录表
CREATE TABLE IF NOT EXISTS review_records (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT,
  word_text TEXT NOT NULL,
  language TEXT NOT NULL,
  next_review_date TEXT,
  consecutive_correct INTEGER NOT NULL DEFAULT 0,
  consecutive_wrong INTEGER NOT NULL DEFAULT 0,
  last_reviewed_at TEXT
);

-- Reader audio listening time. event_id makes client retries idempotent.
CREATE TABLE IF NOT EXISTS listening_time_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  language TEXT NOT NULL,
  seconds INTEGER NOT NULL CHECK (seconds BETWEEN 1 AND 300),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (user_id, event_id)
);
CREATE INDEX IF NOT EXISTS idx_listening_time_user_language
  ON listening_time_events(user_id, language);

-- Retrying one logical import returns its committed lesson IDs.
CREATE TABLE IF NOT EXISTS material_import_receipts (
  owner TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  request_key TEXT NOT NULL,
  signature TEXT NOT NULL,
  lesson_ids TEXT NOT NULL,
  PRIMARY KEY(owner, request_key)
) WITHOUT ROWID;

-- At most one acknowledgement per review card, including after the app restarts.
CREATE TABLE IF NOT EXISTS review_submissions (
  review_id INTEGER PRIMARY KEY REFERENCES review_records(id) ON DELETE CASCADE,
  due_at TEXT NOT NULL,
  result TEXT NOT NULL
);

-- 词组表
CREATE TABLE IF NOT EXISTS phrases (
  id TEXT PRIMARY KEY,
  user_id TEXT,
  text TEXT NOT NULL,
  language TEXT NOT NULL,
  lesson_id TEXT NOT NULL REFERENCES lessons(id) ON DELETE CASCADE,
  start_position INTEGER NOT NULL,
  end_position INTEGER NOT NULL,
  level INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 用户设置表（按用户隔离）
CREATE TABLE IF NOT EXISTS settings (
  user_id TEXT,
  key TEXT NOT NULL,
  value TEXT NOT NULL,
  PRIMARY KEY (user_id, key)
);

-- 发现源表（网络内容发现）
CREATE TABLE IF NOT EXISTS discovery_sources (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('keyword', 'rss', 'site')),
  name TEXT NOT NULL,
  config TEXT NOT NULL,
  language TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 发现任务表
CREATE TABLE IF NOT EXISTS discovery_tasks (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  source_id TEXT NOT NULL REFERENCES discovery_sources(id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK (status IN ('pending', 'running', 'completed', 'failed')),
  item_count INTEGER NOT NULL DEFAULT 0,
  error_message TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 发现收件箱表
CREATE TABLE IF NOT EXISTS discovery_inbox (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  source_id TEXT NOT NULL REFERENCES discovery_sources(id) ON DELETE CASCADE,
  task_id TEXT,
  url TEXT NOT NULL,
  url_hash TEXT NOT NULL,
  title TEXT NOT NULL,
  summary TEXT NOT NULL,
  difficulty_level TEXT NOT NULL,
  language TEXT NOT NULL,
  content TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'unread' CHECK (status IN ('unread', 'imported', 'archived')),
  lesson_id TEXT REFERENCES lessons(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 写作练习记录与反馈（AI 写作辅导）
CREATE TABLE IF NOT EXISTS writing_records (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  mode TEXT NOT NULL CHECK (mode IN ('progressive', 'contrastive', 'proposed')),
  language TEXT NOT NULL CHECK (language IN ('cantonese', 'japanese', 'german', 'italian', 'korean')),
  draft TEXT NOT NULL,
  prompt_context TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS writing_feedback_items (
  id TEXT PRIMARY KEY,
  record_id TEXT NOT NULL REFERENCES writing_records(id) ON DELETE CASCADE,
  dimension TEXT NOT NULL CHECK (dimension IN ('DIM-LITERAL', 'DIM-ORDER', 'DIM-REGISTER', 'DIM-COLLOCATION', 'DIM-MORPHOLOGY')),
  source_fragment TEXT NOT NULL,
  source_start INTEGER,
  source_end INTEGER,
  suggestion TEXT NOT NULL,
  explanation TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS writing_collection (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  source_record_id TEXT NOT NULL REFERENCES writing_records(id) ON DELETE CASCADE,
  language TEXT NOT NULL CHECK (language IN ('cantonese', 'japanese', 'german', 'italian', 'korean')),
  expression TEXT NOT NULL,
  dimension TEXT NOT NULL CHECK (dimension IN ('DIM-LITERAL', 'DIM-ORDER', 'DIM-REGISTER', 'DIM-COLLOCATION', 'DIM-MORPHOLOGY')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(user_id, source_record_id, expression)
);

CREATE TABLE IF NOT EXISTS daily_ai_quota (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  endpoint_key TEXT NOT NULL,
  usage_date TEXT NOT NULL,
  request_count INTEGER NOT NULL DEFAULT 0 CHECK (request_count >= 0),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (user_id, endpoint_key, usage_date)
);

-- 课程阶段性结案快照表（渐进式阅读闭环）
CREATE TABLE IF NOT EXISTS lesson_closures (
  id TEXT PRIMARY KEY,
  lesson_id TEXT NOT NULL REFERENCES lessons(id) ON DELETE CASCADE,
  user_id TEXT,
  stage INTEGER NOT NULL CHECK (stage IN (1, 2, 3)),
  closed_at TEXT NOT NULL DEFAULT (datetime('now')),
  self_rating TEXT CHECK (self_rating IN ('gist', 'smooth', 'hard')),
  pages_read INTEGER NOT NULL DEFAULT 0,
  total_pages INTEGER NOT NULL DEFAULT 1,
  friction_rate REAL NOT NULL DEFAULT 0,
  sentence_translate_rate REAL NOT NULL DEFAULT 0,
  estimated_understanding REAL NOT NULL DEFAULT 0,
  carry_over_words_json TEXT NOT NULL DEFAULT '[]',
  parked_words_json TEXT NOT NULL DEFAULT '[]',
  silent_passed_words_json TEXT NOT NULL DEFAULT '[]',
  vocab_snapshot_json TEXT NOT NULL DEFAULT '{}',
  ai_summary TEXT NOT NULL DEFAULT '',
  gist_quiz_correct INTEGER,
  read_along_used INTEGER NOT NULL DEFAULT 0,
  playback_rate REAL
);

-- 索引
CREATE INDEX IF NOT EXISTS idx_lesson_closures_user_lesson ON lesson_closures(user_id, lesson_id, closed_at DESC);
CREATE INDEX IF NOT EXISTS idx_lesson_closures_lookup ON lesson_closures(lesson_id, COALESCE(user_id, ''), closed_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_lesson_closures_user_stage ON lesson_closures(user_id, stage, closed_at DESC);
CREATE INDEX IF NOT EXISTS idx_writing_records_user_language_time ON writing_records(user_id, language, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_writing_feedback_record ON writing_feedback_items(record_id);
CREATE INDEX IF NOT EXISTS idx_writing_collection_user_language_time ON writing_collection(user_id, language, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_daily_ai_quota_lookup ON daily_ai_quota(user_id, endpoint_key, usage_date);
CREATE INDEX IF NOT EXISTS idx_words_language ON words(language);
CREATE INDEX IF NOT EXISTS idx_words_level ON words(language, level);
CREATE INDEX IF NOT EXISTS idx_lesson_tokens_lesson ON lesson_tokens(lesson_id);
CREATE INDEX IF NOT EXISTS idx_review_next ON review_records(language, next_review_date);
CREATE INDEX IF NOT EXISTS idx_word_definitions_lookup ON word_definitions(word_text, language);
CREATE INDEX IF NOT EXISTS idx_discovery_sources_user ON discovery_sources(user_id);
CREATE INDEX IF NOT EXISTS idx_discovery_inbox_user ON discovery_inbox(user_id, language, status);
CREATE UNIQUE INDEX IF NOT EXISTS idx_discovery_inbox_dedup ON discovery_inbox(user_id, url_hash);

-- 词库快照版本与个人校准偏置状态（每用户 × 每语种）
CREATE TABLE IF NOT EXISTS vocab_snapshot_state (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT,
  language TEXT NOT NULL,
  vocab_version INTEGER NOT NULL DEFAULT 0,
  known_hash TEXT NOT NULL DEFAULT '',
  closures_since_fallback INTEGER NOT NULL DEFAULT 0,
  mastered_since_fallback INTEGER NOT NULL DEFAULT 0,
  jev_bias REAL NOT NULL DEFAULT 0,
  calibration_samples INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_vocab_snapshot_state_unique
  ON vocab_snapshot_state(COALESCE(user_id, ''), language);

-- 文章卡点快照缓存（按词库版本与算法版本冻结）
CREATE TABLE IF NOT EXISTS lesson_blocker_snapshots (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  lesson_id TEXT NOT NULL REFERENCES lessons(id) ON DELETE CASCADE,
  user_id TEXT,
  language TEXT NOT NULL,
  vocab_version INTEGER NOT NULL DEFAULT 0,
  known_hash TEXT NOT NULL DEFAULT '',
  algo_version TEXT NOT NULL,
  rule_version TEXT NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('jev', 'stepfun', 'local-chat', 'llm', 'heuristic')),
  model TEXT,
  unmastered_count INTEGER NOT NULL DEFAULT 0,
  blocker_count INTEGER NOT NULL DEFAULT 0,
  payload_json TEXT NOT NULL DEFAULT '{}',
  computed_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_lesson_blocker_snapshots_unique
  ON lesson_blocker_snapshots(COALESCE(user_id, ''), lesson_id);
CREATE INDEX IF NOT EXISTS idx_lesson_blocker_snapshots_user_lang
  ON lesson_blocker_snapshots(COALESCE(user_id, ''), language, vocab_version);

-- 后台卡点重算持久化队列
CREATE TABLE IF NOT EXISTS blocker_recompute_queue (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  lesson_id TEXT NOT NULL REFERENCES lessons(id) ON DELETE CASCADE,
  user_id TEXT,
  language TEXT NOT NULL,
  priority INTEGER NOT NULL DEFAULT 10,
  reason TEXT NOT NULL,
  target_vocab_version INTEGER NOT NULL DEFAULT 0,
  target_algo_version TEXT NOT NULL,
  force INTEGER NOT NULL DEFAULT 0 CHECK (force IN (0, 1)),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'running', 'done', 'failed')),
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  next_retry_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_blocker_recompute_queue_unique
  ON blocker_recompute_queue(COALESCE(user_id, ''), lesson_id);
CREATE INDEX IF NOT EXISTS idx_blocker_recompute_queue_pick
  ON blocker_recompute_queue(status, priority DESC, updated_at ASC);

