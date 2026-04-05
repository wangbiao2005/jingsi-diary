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

  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    nickname TEXT DEFAULT '',
    role TEXT DEFAULT 'user',
    avatar TEXT DEFAULT '',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS verify_codes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT NOT NULL,
    code TEXT NOT NULL,
    type TEXT DEFAULT 'register',
    expires_at DATETIME NOT NULL,
    used INTEGER DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);
  CREATE INDEX IF NOT EXISTS idx_users_role ON users(role);
  CREATE INDEX IF NOT EXISTS idx_verify_codes_email ON verify_codes(email, type, used);

  CREATE TABLE IF NOT EXISTS app_state (
    key TEXT PRIMARY KEY,
    value TEXT
  );

  CREATE INDEX IF NOT EXISTS idx_posts_deleted_at ON posts(deleted_at);
  CREATE INDEX IF NOT EXISTS idx_posts_tag_deleted ON posts(tag, deleted_at);
  CREATE INDEX IF NOT EXISTS idx_media_post_id ON media(post_id);

  CREATE TABLE IF NOT EXISTS gallery (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    url TEXT NOT NULL,
    name TEXT DEFAULT '',
    description TEXT DEFAULT '',
    uploaded_by INTEGER REFERENCES users(id),
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS videos (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    url TEXT NOT NULL,
    name TEXT DEFAULT '',
    description TEXT DEFAULT '',
    cover TEXT DEFAULT '',
    uploaded_by INTEGER REFERENCES users(id),
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS music (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    url TEXT NOT NULL,
    name TEXT DEFAULT '',
    artist TEXT DEFAULT '',
    cover TEXT DEFAULT '',
    uploaded_by INTEGER REFERENCES users(id),
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );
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
  // users
  getUserByEmail: db.prepare('SELECT * FROM users WHERE email = ?'),
  getUserById: db.prepare('SELECT id, email, nickname, role, avatar, created_at, updated_at FROM users WHERE id = ?'),
  getUserByIdWithPassword: db.prepare('SELECT id, email, nickname, role, avatar, password_hash, created_at, updated_at FROM users WHERE id = ?'),
  insertUser: db.prepare(`
    INSERT INTO users (email, password_hash, nickname, role, created_at, updated_at)
    VALUES (@email, @password_hash, @nickname, @role, @created_at, @updated_at)
  `),
  updateUserProfile: db.prepare(`
    UPDATE users SET nickname = @nickname, avatar = @avatar, updated_at = @updated_at WHERE id = @id
  `),
  updateUserPassword: db.prepare(`
    UPDATE users SET password_hash = @password_hash, updated_at = @updated_at WHERE id = @id
  `),

  // verify_codes
  insertVerifyCode: db.prepare(`
    INSERT INTO verify_codes (email, code, type, expires_at, created_at)
    VALUES (@email, @code, @type, @expires_at, @created_at)
  `),
  getLatestVerifyCode: db.prepare(`
    SELECT * FROM verify_codes WHERE email = ? AND type = ? AND used = 0
    ORDER BY created_at DESC LIMIT 1
  `),
  markVerifyCodeUsed: db.prepare('UPDATE verify_codes SET used = 1 WHERE id = ?'),
  cleanExpiredCodes: db.prepare('DELETE FROM verify_codes WHERE expires_at < ? OR used = 1'),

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

  // gallery
  getGalleryPaged: db.prepare('SELECT * FROM gallery ORDER BY created_at DESC LIMIT ? OFFSET ?'),
  countGallery: db.prepare('SELECT COUNT(*) as total FROM gallery'),
  getGalleryById: db.prepare('SELECT * FROM gallery WHERE id = ?'),
  insertGallery: db.prepare(`
    INSERT INTO gallery (url, name, description, uploaded_by, created_at)
    VALUES (@url, @name, @description, @uploaded_by, @created_at)
  `),
  deleteGallery: db.prepare('DELETE FROM gallery WHERE id = ?'),

  // videos
  getVideosPaged: db.prepare('SELECT * FROM videos ORDER BY created_at DESC LIMIT ? OFFSET ?'),
  countVideos: db.prepare('SELECT COUNT(*) as total FROM videos'),
  getVideoById: db.prepare('SELECT * FROM videos WHERE id = ?'),
  insertVideo: db.prepare(`
    INSERT INTO videos (url, name, description, cover, uploaded_by, created_at)
    VALUES (@url, @name, @description, @cover, @uploaded_by, @created_at)
  `),
  deleteVideo: db.prepare('DELETE FROM videos WHERE id = ?'),

  // music
  getMusicPaged: db.prepare('SELECT * FROM music ORDER BY created_at DESC LIMIT ? OFFSET ?'),
  countMusic: db.prepare('SELECT COUNT(*) as total FROM music'),
  getMusicById: db.prepare('SELECT * FROM music WHERE id = ?'),
  insertMusic: db.prepare(`
    INSERT INTO music (url, name, artist, cover, uploaded_by, created_at)
    VALUES (@url, @name, @artist, @cover, @uploaded_by, @created_at)
  `),
  deleteMusic: db.prepare('DELETE FROM music WHERE id = ?'),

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

// ── 管理员账号 seed（首次启动时写入 users 表）────────
function seedAdminUser() {
  const adminEmail = process.env.ADMIN_USER || 'admin';
  const adminPassHash = process.env.ADMIN_PASS_HASH;
  if (!adminPassHash) return;

  const existing = stmts.getUserByEmail.get(adminEmail);
  if (!existing) {
    const now = new Date().toISOString();
    stmts.insertUser.run({
      email: adminEmail,
      password_hash: adminPassHash,
      nickname: '管理员',
      role: 'admin',
      created_at: now,
      updated_at: now,
    });
  } else if (existing.role !== 'admin') {
    // 确保角色正确
    db.prepare('UPDATE users SET role = ?, password_hash = ?, updated_at = ? WHERE id = ?')
      .run('admin', adminPassHash, new Date().toISOString(), existing.id);
  }
}

// ── 导出 ────────────────────────────────────────
module.exports = { db, stmts, insertSeedData, seedAdminUser, DB_PATH };
