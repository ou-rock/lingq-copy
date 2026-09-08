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
  source_url TEXT,
  audio_url TEXT,
  translation_pairs TEXT,
  video_id TEXT,
  source_channel_id TEXT,
  caption_track_languages TEXT
);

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
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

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

-- TTS 每日已计费使用量。按用户和 UTC 日期持久化，重启后继续执行硬性配额。
CREATE TABLE IF NOT EXISTS tts_daily_quota (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  usage_date TEXT NOT NULL,
  request_count INTEGER NOT NULL DEFAULT 0 CHECK (request_count >= 0),
  character_count INTEGER NOT NULL DEFAULT 0 CHECK (character_count >= 0),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, usage_date)
);

-- TTS 费用与全局并发预留。生命周期状态由 Cost Guard 原子推进。
CREATE TABLE IF NOT EXISTS tts_cost_reservations (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  usage_date TEXT NOT NULL,
  character_count INTEGER NOT NULL CHECK (character_count > 0),
  reserved_at_ms INTEGER NOT NULL,
  started_at_ms INTEGER,
  expires_at_ms INTEGER NOT NULL,
  released_at_ms INTEGER,
  state TEXT NOT NULL CHECK (state IN ('reserved', 'started', 'released', 'expired'))
);

-- 已通过完整缓存校验后授予的用户级音频访问权。
CREATE TABLE IF NOT EXISTS tts_cache_grants (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  cache_id TEXT NOT NULL,
  granted_at TEXT NOT NULL,
  PRIMARY KEY (user_id, cache_id)
);

-- 索引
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
CREATE INDEX IF NOT EXISTS idx_tts_daily_quota_usage
  ON tts_daily_quota(usage_date, user_id);
CREATE INDEX IF NOT EXISTS idx_tts_cost_reservations_user_time
  ON tts_cost_reservations(user_id, reserved_at_ms);
CREATE INDEX IF NOT EXISTS idx_tts_cost_reservations_active
  ON tts_cost_reservations(state, expires_at_ms);
CREATE INDEX IF NOT EXISTS idx_tts_cache_grants_lookup
  ON tts_cache_grants(cache_id, user_id);

