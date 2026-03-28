const Database = require('better-sqlite3');
const path = require('path');
const crypto = require('crypto');

const DB_PATH = process.env.DB_PATH || path.join(__dirname, 'data.db');

const db = new Database(DB_PATH, { verbose: null });

// 开启 WAL 模式提升并发性能
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

// ── 建表 ────────────────────────────────────────
db.exec(`
  CREATE TABLE IF NOT EXISTS posts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    content TEXT NOT NULL,
    summary TEXT,
    tag TEXT DEFAULT '生活随笔',
    cover TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT,
    deleted_at TEXT
  );

  CREATE TABLE IF NOT EXISTS media (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    post_id INTEGER NOT NULL,
    type TEXT NOT NULL,
    url TEXT NOT NULL,
    name TEXT,
    FOREIGN KEY (post_id) REFERENCES posts(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS subscribers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT NOT NULL UNIQUE,
    confirmed INTEGER DEFAULT 0,
    subscribed_at TEXT,
    confirmed_at TEXT,
    unsubscribe_token TEXT
  );

  CREATE TABLE IF NOT EXISTS pending_subscribers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT NOT NULL UNIQUE,
    token TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    requested_at TEXT
  );

  CREATE TABLE IF NOT EXISTS send_failures (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT NOT NULL,
    error TEXT,
    created_at TEXT
  );

  CREATE TABLE IF NOT EXISTS app_state (
    key TEXT PRIMARY KEY,
    value TEXT
  );

  CREATE TABLE IF NOT EXISTS email_jobs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    job_type TEXT NOT NULL,
    subject TEXT NOT NULL,
    recipient_email TEXT NOT NULL,
    html_body TEXT NOT NULL,
    status TEXT DEFAULT 'pending',
    attempts INTEGER DEFAULT 0,
    max_attempts INTEGER DEFAULT 3,
    last_error TEXT,
    batch_id TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT
  );

  CREATE INDEX IF NOT EXISTS idx_email_jobs_batch ON email_jobs(batch_id);
  CREATE INDEX IF NOT EXISTS idx_email_jobs_status ON email_jobs(status);

  CREATE TABLE IF NOT EXISTS email_batches (
    id TEXT PRIMARY KEY,
    job_type TEXT NOT NULL,
    total INTEGER NOT NULL,
    sent INTEGER DEFAULT 0,
    failed INTEGER DEFAULT 0,
    status TEXT DEFAULT 'processing',
    created_at TEXT NOT NULL,
    completed_at TEXT
  );

  CREATE INDEX IF NOT EXISTS idx_posts_deleted_at ON posts(deleted_at);
  CREATE INDEX IF NOT EXISTS idx_posts_tag_deleted ON posts(tag, deleted_at);
  CREATE INDEX IF NOT EXISTS idx_media_post_id ON media(post_id);
`);

// ── FTS5 全文索引（trigram 适配中文） ─────────────
// 如果旧的 FTS 表存在但 tokenizer 不匹配，重建
const ftsInfo = db.prepare("SELECT sql FROM sqlite_master WHERE name = 'posts_fts'").get();
if (ftsInfo && !ftsInfo.sql.includes('trigram')) {
  db.exec('DROP TABLE IF EXISTS posts_fts');
  db.exec('DROP TRIGGER IF EXISTS posts_ai');
  db.exec('DROP TRIGGER IF EXISTS posts_ad');
  db.exec('DROP TRIGGER IF EXISTS posts_au');
}

db.exec(`
  CREATE VIRTUAL TABLE IF NOT EXISTS posts_fts USING fts5(
    title, content, tag,
    content='posts',
    content_rowid='id',
    tokenize='trigram'
  );

  -- 触发器：插入时同步 FTS
  CREATE TRIGGER IF NOT EXISTS posts_ai AFTER INSERT ON posts BEGIN
    INSERT INTO posts_fts(rowid, title, content, tag)
    VALUES (new.id, new.title, new.content, new.tag);
  END;

  -- 触发器：删除时同步 FTS
  CREATE TRIGGER IF NOT EXISTS posts_ad AFTER DELETE ON posts BEGIN
    INSERT INTO posts_fts(posts_fts, rowid, title, content, tag)
    VALUES ('delete', old.id, old.title, old.content, old.tag);
  END;

  -- 触发器：更新时同步 FTS
  CREATE TRIGGER IF NOT EXISTS posts_au AFTER UPDATE ON posts BEGIN
    INSERT INTO posts_fts(posts_fts, rowid, title, content, tag)
    VALUES ('delete', old.id, old.title, old.content, old.tag);
    INSERT INTO posts_fts(rowid, title, content, tag)
    VALUES (new.id, new.title, new.content, new.tag);
  END;
`);

// ── 初始化 app_state ─────────────────────────────
const getState = db.prepare('SELECT value FROM app_state WHERE key = ?');
const setState = db.prepare('INSERT OR REPLACE INTO app_state (key, value) VALUES (?, ?)');

if (!getState.get('consecutiveFailCount')) {
  setState.run('consecutiveFailCount', '0');
}

// ── 预编译语句 ───────────────────────────────────
const stmts = {
  // posts
  getPosts: db.prepare('SELECT * FROM posts WHERE deleted_at IS NULL ORDER BY id DESC'),
  getPostsByTag: db.prepare('SELECT * FROM posts WHERE deleted_at IS NULL AND tag = ? ORDER BY id DESC'),
  getPostsPaged: db.prepare('SELECT * FROM posts WHERE deleted_at IS NULL ORDER BY id DESC LIMIT ? OFFSET ?'),
  getPostsByTagPaged: db.prepare('SELECT * FROM posts WHERE deleted_at IS NULL AND tag = ? ORDER BY id DESC LIMIT ? OFFSET ?'),
  getPostsPagedWithMedia: db.prepare(`
    SELECT p.*, GROUP_CONCAT(m.type || ':::' || m.url || ':::' || COALESCE(m.name,''), '|||') as media_str
    FROM posts p LEFT JOIN media m ON p.id = m.post_id
    WHERE p.deleted_at IS NULL
    GROUP BY p.id ORDER BY p.id DESC LIMIT ? OFFSET ?
  `),
  getPostsByTagPagedWithMedia: db.prepare(`
    SELECT p.*, GROUP_CONCAT(m.type || ':::' || m.url || ':::' || COALESCE(m.name,''), '|||') as media_str
    FROM posts p LEFT JOIN media m ON p.id = m.post_id
    WHERE p.deleted_at IS NULL AND p.tag = ?
    GROUP BY p.id ORDER BY p.id DESC LIMIT ? OFFSET ?
  `),
  countPosts: db.prepare('SELECT COUNT(*) as total FROM posts WHERE deleted_at IS NULL'),
  countPostsByTag: db.prepare('SELECT COUNT(*) as total FROM posts WHERE deleted_at IS NULL AND tag = ?'),
  getPostById: db.prepare('SELECT * FROM posts WHERE id = ? AND deleted_at IS NULL'),
  insertPost: db.prepare(`
    INSERT INTO posts (title, content, summary, tag, cover, created_at, updated_at)
    VALUES (@title, @content, @summary, @tag, @cover, @created_at, @updated_at)
  `),
  updatePost: db.prepare(`
    UPDATE posts SET title = @title, content = @content, summary = @summary,
    tag = @tag, cover = @cover, updated_at = @updated_at
    WHERE id = @id AND deleted_at IS NULL
  `),
  softDeletePost: db.prepare('UPDATE posts SET deleted_at = ? WHERE id = ? AND deleted_at IS NULL'),
  hardDeletePost: db.prepare('DELETE FROM posts WHERE id = ?'),

  // media
  getMediaByPostId: db.prepare('SELECT * FROM media WHERE post_id = ?'),
  insertMedia: db.prepare('INSERT INTO media (post_id, type, url, name) VALUES (@post_id, @type, @url, @name)'),
  deleteMediaByPostId: db.prepare('DELETE FROM media WHERE post_id = ?'),

  // subscribers
  getSubscribers: db.prepare('SELECT * FROM subscribers WHERE confirmed = 1'),
  getAllSubscribers: db.prepare('SELECT * FROM subscribers'),
  getSubscriberByEmail: db.prepare('SELECT * FROM subscribers WHERE email = ?'),
  insertSubscriber: db.prepare(`
    INSERT INTO subscribers (email, confirmed, subscribed_at, confirmed_at, unsubscribe_token)
    VALUES (@email, @confirmed, @subscribed_at, @confirmed_at, @unsubscribe_token)
  `),
  deleteSubscriberByEmail: db.prepare('DELETE FROM subscribers WHERE email = ?'),

  // pending_subscribers
  getPendingByEmail: db.prepare('SELECT * FROM pending_subscribers WHERE email = ?'),
  getAllPending: db.prepare('SELECT * FROM pending_subscribers'),
  insertPending: db.prepare(`
    INSERT INTO pending_subscribers (email, token, expires_at, requested_at)
    VALUES (@email, @token, @expires_at, @requested_at)
  `),
  deletePendingByEmail: db.prepare('DELETE FROM pending_subscribers WHERE email = ?'),

  // send_failures
  insertFailure: db.prepare('INSERT INTO send_failures (email, error, created_at) VALUES (@email, @error, @created_at)'),
  deleteFailureByEmail: db.prepare('DELETE FROM send_failures WHERE email = ?'),

  // tags
  getTags: db.prepare('SELECT tag, COUNT(*) as count FROM posts WHERE deleted_at IS NULL GROUP BY tag ORDER BY count DESC'),

  // FTS search
  searchFTS: db.prepare(`
    SELECT p.* FROM posts p
    JOIN posts_fts fts ON p.id = fts.rowid
    WHERE posts_fts MATCH ? AND p.deleted_at IS NULL
    ORDER BY fts.rank
  `),

  // app_state
  getState: getState,
  setState: setState,

  // email_jobs
  insertEmailJob: db.prepare(`
    INSERT INTO email_jobs (job_type, subject, recipient_email, html_body, status, max_attempts, batch_id, created_at)
    VALUES (@job_type, @subject, @recipient_email, @html_body, 'pending', @max_attempts, @batch_id, @created_at)
  `),
  getPendingJobs: db.prepare(`
    SELECT * FROM email_jobs WHERE status = 'pending' AND attempts < max_attempts
    ORDER BY created_at ASC LIMIT ?
  `),
  updateJobStatus: db.prepare(`
    UPDATE email_jobs SET status = @status, attempts = @attempts, last_error = @last_error, updated_at = @updated_at
    WHERE id = @id
  `),
  getJobsByBatch: db.prepare('SELECT * FROM email_jobs WHERE batch_id = ?'),
  getBatchStats: db.prepare(`
    SELECT status, COUNT(*) as count FROM email_jobs WHERE batch_id = ? GROUP BY status
  `),

  // email_batches
  insertBatch: db.prepare(`
    INSERT INTO email_batches (id, job_type, total, status, created_at)
    VALUES (@id, @job_type, @total, 'processing', @created_at)
  `),
  updateBatch: db.prepare(`
    UPDATE email_batches SET sent = @sent, failed = @failed, status = @status, completed_at = @completed_at
    WHERE id = @id
  `),
  getBatch: db.prepare('SELECT * FROM email_batches WHERE id = ?'),
  getRecentBatches: db.prepare('SELECT * FROM email_batches ORDER BY created_at DESC LIMIT ?'),
  getLastBatchByType: db.prepare('SELECT * FROM email_batches WHERE job_type = ? ORDER BY created_at DESC LIMIT 1'),

  // subscriber by token
  getSubscriberByToken: db.prepare('SELECT * FROM subscribers WHERE unsubscribe_token = ?'),
  deleteSubscriberByToken: db.prepare('DELETE FROM subscribers WHERE unsubscribe_token = ?'),
};

// ── 写入示例数据（空表时）────────────────────────
const insertSeedData = db.transaction(() => {
  const count = db.prepare('SELECT COUNT(*) as c FROM posts').get().c;
  if (count > 0) return;

  const now = new Date().toLocaleString('zh-CN');
  const seeds = [
    { title: '雨后的清晨，万物都在呼吸', tag: '生活随笔', content: '推开窗，湿润的空气裹挟着泥土与草叶的气息扑面而来。这一刻，我忘记了昨日所有的焦虑。\n\n窗外的树叶上还挂着细小的水珠，在晨光中闪烁着微微的光芒。远处的山峦被薄雾笼罩，像是一幅未完成的水墨画。\n\n我泡了一杯热茶，坐在窗边，就这样静静地看了很久。有些时刻，不需要记录，不需要拍照，只需要让它流过你的身体，成为你的一部分。\n\n这就是生活里最珍贵的东西——那些无法言说的宁静。' },
    { title: '《百年孤独》里的时间与遗忘', tag: '读书笔记', content: '马尔克斯说，一个人只有在失忆之后，才能真正开始生活。这句话陪伴了我整个冬天。\n\n第一次读《百年孤独》是在大学的图书馆里，那时候完全不明白书里那些循环往复的名字意味着什么。第二次读是在一个失恋后的深夜，忽然就懂了——布恩迪亚家族的孤独，其实是人类共同的宿命。\n\n也许，遗忘不是悲剧，而是一种慈悲。让我们得以重新开始，重新爱，重新相信。' },
    { title: '学会与不完美的自己和解', tag: '生活随笔', content: '三十岁之后，我才慢慢明白：那些自以为的缺陷，也许正是让你独一无二的东西。\n\n我曾经很长一段时间都在和自己较劲。直到有一天，一个朋友对我说："你知道吗，我一直很羡慕你对生活的敏感。"\n\n那一刻我愣了很久。原来我以为是弱点的东西，在别人眼里是天赋。\n\n从那以后，我开始试着真正地接纳——接纳那个有时软弱、有时迷茫、但一直在努力的自己。' },
  ];

  for (const s of seeds) {
    const summary = s.content.slice(0, 60) + '……';
    stmts.insertPost.run({ title: s.title, content: s.content, summary, tag: s.tag, cover: null, created_at: now, updated_at: now });
  }

  // 重建 FTS 索引
  db.exec("INSERT INTO posts_fts(posts_fts) VALUES ('rebuild')");
});

// ── 导出 ────────────────────────────────────────
module.exports = { db, stmts, insertSeedData, DB_PATH };
