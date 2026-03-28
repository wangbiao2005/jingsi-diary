/**
 * 迁移脚本：将 db.json (lowdb) 数据导入 SQLite (data.db)
 *
 * 用法: node migrate.js
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const JSON_PATH = path.join(__dirname, 'db.json');

if (!fs.existsSync(JSON_PATH)) {
  console.log('未找到 db.json，无需迁移。');
  process.exit(0);
}

const { db, stmts } = require('./database');

const raw = JSON.parse(fs.readFileSync(JSON_PATH, 'utf8'));

console.log('开始迁移 db.json → SQLite ...');
console.log(`  posts: ${(raw.posts || []).length}`);
console.log(`  subscribers: ${(raw.subscribers || []).length}`);
console.log(`  pendingSubscribers: ${(raw.pendingSubscribers || []).length}`);
console.log(`  sendFailures: ${(raw.sendFailures || []).length}`);

const migrate = db.transaction(() => {
  // 清空现有数据（安全起见，迁移前清空）
  db.exec('DELETE FROM send_failures');
  db.exec('DELETE FROM media');
  db.exec('DELETE FROM pending_subscribers');
  db.exec('DELETE FROM subscribers');
  db.exec('DELETE FROM posts');

  // 迁移 posts
  const insertPostWithId = db.prepare(`
    INSERT INTO posts (id, title, content, summary, tag, cover, created_at, updated_at)
    VALUES (@id, @title, @content, @summary, @tag, @cover, @created_at, @updated_at)
  `);
  const insertMedia = db.prepare(`
    INSERT INTO media (post_id, type, url, name) VALUES (@post_id, @type, @url, @name)
  `);

  for (const p of (raw.posts || [])) {
    insertPostWithId.run({
      id: p.id,
      title: p.title,
      content: p.content,
      summary: p.summary || (p.content || '').slice(0, 60) + '……',
      tag: p.tag || '生活随笔',
      cover: p.cover || null,
      created_at: p.created_at || new Date().toISOString(),
      updated_at: p.updated_at || null,
    });

    // 解析 media JSON 字符串
    let mediaList = [];
    try {
      mediaList = JSON.parse(p.media || '[]');
    } catch {}

    for (const m of mediaList) {
      insertMedia.run({
        post_id: p.id,
        type: m.type || 'image',
        url: m.url || '',
        name: m.name || null,
      });
    }
  }

  // 重置 autoincrement 以保持 id 连续
  const maxPostId = raw.nextId ? raw.nextId - 1 : (raw.posts || []).length;
  db.exec(`UPDATE sqlite_sequence SET seq = ${maxPostId} WHERE name = 'posts'`);

  // 迁移 subscribers
  for (const s of (raw.subscribers || [])) {
    const token = crypto.randomBytes(32).toString('hex');
    stmts.insertSubscriber.run({
      email: s.email,
      confirmed: 1,
      subscribed_at: s.subscribed_at || new Date().toISOString(),
      confirmed_at: s.confirmed_at || new Date().toISOString(),
      unsubscribe_token: token,
    });
  }

  // 迁移 pendingSubscribers
  for (const p of (raw.pendingSubscribers || [])) {
    stmts.insertPending.run({
      email: p.email,
      token: p.token,
      expires_at: p.expiresAt || (Date.now() + 86400000),
      requested_at: p.requested_at || new Date().toISOString(),
    });
  }

  // 迁移 sendFailures
  for (const f of (raw.sendFailures || [])) {
    stmts.insertFailure.run({
      email: f.email,
      error: f.error || '',
      created_at: f.at || new Date().toISOString(),
    });
  }

  // 迁移 app_state
  stmts.setState.run('consecutiveFailCount', String(raw.consecutiveFailCount || 0));
});

try {
  migrate();

  // 重建 FTS 索引
  db.exec("INSERT INTO posts_fts(posts_fts) VALUES ('rebuild')");

  console.log('\n✅ 迁移成功！');

  // 验证
  const postCount = db.prepare('SELECT COUNT(*) as c FROM posts').get().c;
  const subCount = db.prepare('SELECT COUNT(*) as c FROM subscribers').get().c;
  const pendingCount = db.prepare('SELECT COUNT(*) as c FROM pending_subscribers').get().c;
  console.log(`  验证 → posts: ${postCount}, subscribers: ${subCount}, pending: ${pendingCount}`);

  // 备份旧文件
  const backupName = `db.json.bak-${Date.now()}`;
  fs.copyFileSync(JSON_PATH, path.join(__dirname, backupName));
  console.log(`  原 db.json 已备份为 ${backupName}`);
} catch (err) {
  console.error('❌ 迁移失败:', err.message);
  process.exit(1);
} finally {
  db.close();
}
