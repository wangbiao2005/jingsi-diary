const express = require('express');
const Sentry = require('@sentry/node');

// ── Sentry 初始化（必须在其他 require 之前）────────────
Sentry.init({
  dsn: process.env.SENTRY_DSN || '',
  environment: process.env.NODE_ENV || 'development',
  tracesSampleRate: 0.2,
});

const multer = require('multer');
const cors = require('cors');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { body, validationResult } = require('express-validator');
const winston = require('winston');
require('winston-daily-rotate-file');
const compression = require('compression');
const rateLimit = require('express-rate-limit');
const helmet = require('helmet');
const DOMPurify = require('dompurify');
const { JSDOM } = require('jsdom');
const nodemailer = require('nodemailer');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const { LRUCache } = require('lru-cache');
const morgan = require('morgan');
const cron = require('node-cron');
const emailQueue = require('./email-queue');
const emailTemplate = require('./email-template');
const cloudinary = require('cloudinary').v2;

// 加载环境变量
require('dotenv').config();

// ── Cloudinary 配置 ──────────────────────────────
if (process.env.CLOUDINARY_CLOUD_NAME) {
  cloudinary.config({
    cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
    api_key: process.env.CLOUDINARY_API_KEY,
    api_secret: process.env.CLOUDINARY_API_SECRET,
    secure: true
  });
  console.log('☁ Cloudinary CDN 已启用');
} else {
  console.warn('⚠ Cloudinary 未配置，图片将使用本地存储');
}

// 上传文件到 Cloudinary
async function uploadToCloudinary(filePath, resourceType = 'image') {
  if (!process.env.CLOUDINARY_CLOUD_NAME) return null;
  try {
    const result = await cloudinary.uploader.upload(filePath, {
      folder: 'jingsi-diary',
      resource_type: resourceType,
      quality: 'auto',
      fetch_format: 'auto'
    });
    // 上传成功后删除本地临时文件
    fs.unlink(filePath, () => {});
    return result.secure_url;
  } catch (err) {
    logger.error(`Cloudinary 上传失败: ${err.message}`);
    return null;
  }
}

// ── 启动环境校验 ──────────────────────────────────
const REQUIRED_ENV = ['JWT_SECRET', 'ADMIN_USER', 'ADMIN_PASS_HASH'];
const missing = REQUIRED_ENV.filter(k => !process.env[k]);
if (missing.length) {
  console.error(`\n✖ 缺少必需环境变量: ${missing.join(', ')}`);
  console.error('  请在 .env 文件中配置后重新启动\n');
  process.exit(1);
}
if (!process.env.EMAIL_HOST || !process.env.EMAIL_USER || !process.env.EMAIL_PASS) {
  console.warn('⚠ 邮件相关环境变量未完整配置，邮件功能将不可用');
}

const app = express();
const PORT = process.env.PORT || 3000;

// 日志配置
const logger = winston.createLogger({
  level: 'info',
  format: winston.format.combine(
    winston.format.timestamp(),
    winston.format.printf(({ timestamp, level, message }) => `${timestamp} [${level}]: ${message}`)
  ),
  transports: [
    new winston.transports.Console(),
    new winston.transports.DailyRotateFile({
      filename: 'logs/error-%DATE%.log',
      datePattern: 'YYYY-MM-DD',
      level: 'error',
      maxSize: '20m',
      maxFiles: '14d'
    }),
    new winston.transports.DailyRotateFile({
      filename: 'logs/combined-%DATE%.log',
      datePattern: 'YYYY-MM-DD',
      maxSize: '20m',
      maxFiles: '14d'
    })
  ]
});

// 创建日志目录
if (!fs.existsSync('logs')) fs.mkdirSync('logs');

// XSS 防护配置
const window = new JSDOM('').window;
const DOMPurifyInstance = DOMPurify(window);

// LRU 缓存（最多 100 条，5 分钟 TTL）
const cache = new LRUCache({ max: 100, ttl: 5 * 60 * 1000 });

// 精准缓存失效：只清除搜索/建议/标签缓存，不清除无关项
function invalidatePostCache() {
  for (const key of cache.keys()) {
    if (key.startsWith('search_') || key.startsWith('suggest_') || key === 'tags_all') {
      cache.delete(key);
    }
  }
}

// 邮件传输器
const smtpPort = Number(process.env.EMAIL_PORT) || 587;
const transporter = nodemailer.createTransport({
  host: process.env.EMAIL_HOST,
  port: smtpPort,
  secure: smtpPort === 465,
  auth: {
    user: process.env.EMAIL_USER,
    pass: process.env.EMAIL_PASS
  }
});

// 发送前检查连接是否正常
transporter.verify().then(() => {
  logger.info('SMTP 连接测试成功');
}).catch(err => {
  logger.error('SMTP 连接测试失败', err);
  console.error('SMTP 连接测试失败', err);
});

// ── 目录初始化 ──────────────────────────────────
['uploads', 'public'].forEach(d => {
  if (!fs.existsSync(d)) fs.mkdirSync(d, { recursive: true });
});

// ── 数据库初始化（SQLite via better-sqlite3）──────────
const { db, stmts, insertSeedData, DB_PATH } = require('./database');

// 写入示例数据（仅空表时）
insertSeedData();

// ── 初始化邮件队列 ──────────────────────────────
emailQueue.init({
  transporter,
  logger,
  stmts,
  db,
  emailUser: process.env.EMAIL_USER,
});

// ── 中间件 ─────────────────────────────────────
app.use(compression());
app.set('etag', true); // 启用 ETag

// HTTP 请求日志（morgan → winston）
app.use(morgan('short', {
  stream: { write: (msg) => logger.info(msg.trim()) }
}));

// Helmet 安全响应头
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'", "'unsafe-inline'", "https://cdn.jsdelivr.net", "https://unpkg.com"],
      styleSrc: ["'self'", "'unsafe-inline'", "https://cdn.jsdelivr.net", "https://fonts.googleapis.com"],
      imgSrc: ["'self'", "data:", "blob:", "/uploads/", "https://res.cloudinary.com"],
      fontSrc: ["'self'", "https://fonts.gstatic.com", "https://cdn.jsdelivr.net"],
      mediaSrc: ["'self'", "/uploads/", "https://res.cloudinary.com"],
      connectSrc: ["'self'"],
      frameSrc: ["'none'"],
      objectSrc: ["'none'"],
      baseUri: ["'self'"]
    }
  },
  crossOriginEmbedderPolicy: false
}));

// 速率限制 — 读写分离
const isDev = (process.env.NODE_ENV || 'development') === 'development';
const readLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: isDev ? 2000 : 500,
  message: '请求过于频繁，请稍后再试'
});
const writeLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: isDev ? 500 : 50,
  message: '请求过于频繁，请稍后再试'
});
app.use('/api/', function (req, res, next) {
  if (req.method === 'GET') return readLimiter(req, res, next);
  return writeLimiter(req, res, next);
});

// 登录接口专用限流
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: isDev ? 50 : 5,
  message: { error: '登录尝试过于频繁，请 15 分钟后再试' },
  standardHeaders: true,
  legacyHeaders: false
});

// CORS 优化
const corsOptions = {
  origin: process.env.ALLOWED_ORIGINS ? process.env.ALLOWED_ORIGINS.split(',') : ['http://localhost:3000'],
  methods: ['GET', 'POST', 'PUT', 'DELETE'],
  allowedHeaders: ['Content-Type', 'Authorization']
};
app.use(cors(corsOptions));

// sw.js 不缓存 — 确保 Service Worker 总是最新
app.get('/sw.js', (req, res) => {
  res.set('Cache-Control', 'no-cache, no-store, must-revalidate');
  res.set('Pragma', 'no-cache');
  res.set('Expires', '0');
  res.sendFile(path.join(__dirname, 'public', 'sw.js'));
});
// 静态文件缓存
app.use(express.static('public', {
  maxAge: '1h',
  etag: true
}));
app.use('/uploads', express.static('uploads', {
  maxAge: '7d', // 7 天
  etag: true
}));

app.use(express.json());

// 错误处理中间件
app.use((err, req, res, next) => {
  // Multer 文件上传错误
  if (err instanceof multer.MulterError) {
    if (err.code === 'LIMIT_FILE_SIZE') {
      return res.status(400).json({ error: '文件大小超过限制（单个文件最大 10MB）' });
    }
    return res.status(400).json({ error: `上传错误: ${err.message}` });
  }
  if (err.message && err.message.includes('不允许的文件类型')) {
    return res.status(400).json({ error: err.message });
  }
  // 上报到 Sentry
  Sentry.captureException(err);
  logger.error(`Error: ${err.message}, Stack: ${err.stack}`);
  res.status(500).json({ error: '服务器内部错误' });
});

// ── JWT 认证中间件 ──────────────────────────────
const authMiddleware = (req, res, next) => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: '未登录，请先登录' });
  }
  const token = authHeader.split(' ')[1];
  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    req.admin = decoded;
    next();
  } catch (err) {
    return res.status(401).json({ error: '登录已过期，请重新登录' });
  }
};

// ── 文件上传 ────────────────────────────────────
const ALLOWED_MIMETYPES = new Set([
  'image/jpeg', 'image/png', 'image/gif', 'image/webp', 'video/mp4'
]);

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, 'uploads/'),
  filename: (req, file, cb) => {
    const hash = crypto.randomBytes(16).toString('hex');
    const ext = path.extname(file.originalname).toLowerCase();
    // 只保留安全的扩展名字符
    const safeExt = ext.replace(/[^a-z0-9.]/gi, '');
    cb(null, `${Date.now()}-${hash}${safeExt}`);
  }
});

const fileFilter = (req, file, cb) => {
  if (ALLOWED_MIMETYPES.has(file.mimetype)) {
    cb(null, true);
  } else {
    cb(new Error(`不允许的文件类型: ${file.mimetype}，仅支持 JPEG、PNG、GIF、WebP 图片和 MP4 视频`), false);
  }
};

const upload = multer({
  storage,
  fileFilter,
  limits: {
    fileSize: 10 * 1024 * 1024,   // 单个文件最大 10MB
    files: 20,
    fieldSize: 50 * 1024 * 1024    // 总大小限制 50MB
  },
});

// ── API ─────────────────────────────────────────

// GET /api/health（增强版：含数据库状态 + 磁盘占用）
app.get('/api/health', (req, res) => {
  let dbOk = false;
  try { db.prepare('SELECT 1').get(); dbOk = true; } catch {}

  let diskUsage = {};
  try {
    const dbStat = fs.statSync(DB_PATH);
    const uploadFiles = fs.readdirSync('uploads');
    let uploadsSize = 0;
    uploadFiles.forEach(f => {
      try { uploadsSize += fs.statSync(path.join('uploads', f)).size; } catch {}
    });
    diskUsage = {
      database: (dbStat.size / 1024 / 1024).toFixed(2) + ' MB',
      uploads: (uploadsSize / 1024 / 1024).toFixed(2) + ' MB'
    };
  } catch {}

  res.json({
    status: dbOk ? 'ok' : 'degraded',
    timestamp: new Date().toISOString(),
    uptime: Math.floor(process.uptime()) + 's',
    memoryMB: (process.memoryUsage().rss / 1024 / 1024).toFixed(1),
    database: dbOk ? 'connected' : 'error',
    disk: diskUsage
  });
});

// POST /api/login（含独立严格限流）
app.post('/api/login', loginLimiter, [
  body('username').trim().notEmpty().withMessage('用户名不能为空'),
  body('password').trim().notEmpty().withMessage('密码不能为空')
], async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ error: errors.array()[0].msg });
  }

  const { username, password } = req.body;
  const adminUser = process.env.ADMIN_USER || 'admin';
  const adminPassHash = process.env.ADMIN_PASS_HASH;

  if (!adminPassHash) {
    logger.error('ADMIN_PASS_HASH 未配置');
    return res.status(500).json({ error: '服务器认证未配置' });
  }

  if (username !== adminUser || !bcrypt.compareSync(password, adminPassHash)) {
    logger.warn(`登录失败: ${username}`);
    return res.status(401).json({ error: '用户名或密码错误' });
  }

  const token = jwt.sign({ username: adminUser, role: 'admin' }, process.env.JWT_SECRET, { expiresIn: '24h' });
  logger.info(`管理员登录成功: ${adminUser}`);
  res.json({ token, expiresIn: 86400 });
});

// POST /api/upload-bg（需要认证）
app.post('/api/upload-bg', authMiddleware, upload.single('file'), async (req, res) => {
  if (!req.file) {
    return res.status(400).json({ error: '无文件上传' });
  }
  const localPath = `/uploads/${req.file.filename}`;
  const cdnUrl = await uploadToCloudinary(req.file.path);
  const finalUrl = cdnUrl || localPath;
  logger.info(`背景上传成功: ${finalUrl}`);
  res.json({ url: finalUrl });
});

// POST /api/ai-assist（AI 写作辅助，需要认证）
app.post('/api/ai-assist', authMiddleware, express.json(), async (req, res) => {
  const apiKey = process.env.AI_API_KEY;
  const apiUrl = process.env.AI_API_URL || 'https://api.deepseek.com/v1/chat/completions';
  const model = process.env.AI_MODEL || 'deepseek-chat';
  if (!apiKey) return res.status(500).json({ error: '未配置 AI_API_KEY' });

  const { content, action } = req.body;
  if (!content || !action) return res.status(400).json({ error: '缺少 content 或 action' });
  if (content.length > 8000) return res.status(400).json({ error: '内容过长，请缩短后重试' });

  const prompts = {
    polish: '你是一位文学编辑。请润色以下中文文章，保持原意，让文字更流畅优美，提升可读性。只返回润色后的文章正文，不需要任何解释。',
    expand: '你是一位文学创作助手。请在保持原意的基础上，将以下内容扩写得更丰富、更有画面感和细节。只返回扩写后的正文，不需要任何解释。',
    summarize: '请为以下文章生成一段 80 字以内的简洁摘要，直接返回摘要文字，不需要前缀和解释。',
    continue: '你是一位文学创作助手。请根据以下文章内容，自然地续写下去，保持风格一致。只返回续写部分，不需要任何解释。'
  };
  const systemPrompt = prompts[action];
  if (!systemPrompt) return res.status(400).json({ error: '不支持的 action' });

  try {
    const response = await fetch(apiUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${apiKey}` },
      body: JSON.stringify({
        model,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content }
        ],
        max_tokens: 2000,
        temperature: 0.7
      })
    });
    if (!response.ok) {
      const errText = await response.text();
      logger.error(`AI API 错误: ${response.status} ${errText}`);
      return res.status(502).json({ error: 'AI 服务暂不可用' });
    }
    const data = await response.json();
    const result = data.choices?.[0]?.message?.content || '';
    res.json({ result });
  } catch (err) {
    logger.error(`AI 请求失败: ${err.message}`);
    res.status(502).json({ error: 'AI 服务请求失败' });
  }
});

// GET /api/posts（带 ETag 条件请求）
app.get('/api/posts', (req, res) => {
  const { page = 1, limit = 6, tag } = req.query;
  const pageNum = Math.max(1, Number(page));
  const limitNum = Math.max(1, Math.min(100, Number(limit)));
  const offset = (pageNum - 1) * limitNum;

  const total = tag ? stmts.countPostsByTag.get(tag).total : stmts.countPosts.get().total;
  const pages = Math.ceil(total / limitNum);
  const rows = tag
    ? stmts.getPostsByTagPagedWithMedia.all(tag, limitNum, offset)
    : stmts.getPostsPagedWithMedia.all(limitNum, offset);

  const posts = rows.map(p => {
    const { media_str, ...rest } = p;
    return { ...rest, media: JSON.stringify(parseMediaStr(media_str)) };
  });

  const result = { posts, total, page: pageNum, pages };

  // ETag：基于结果内容的哈希
  const etag = crypto.createHash('md5').update(JSON.stringify(result)).digest('hex');
  res.set('ETag', `"${etag}"`);
  res.set('Cache-Control', 'private, max-age=0, must-revalidate');
  if (req.headers['if-none-match'] === `"${etag}"`) {
    return res.status(304).end();
  }
  res.json(result);
});

// GET /api/posts/:id
app.get('/api/posts/:id', (req, res) => {
  const post = stmts.getPostById.get(Number(req.params.id));
  if (!post) return res.status(404).json({ error: '文章不存在' });
  const media = stmts.getMediaByPostId.all(post.id);
  res.json({ ...post, media: JSON.stringify(media) });
});

// POST /api/posts（需要认证）
app.post('/api/posts', authMiddleware, upload.array('files', 20), [
  body('title').trim().isLength({ min: 1, max: 200 }).withMessage('标题长度应在1-200字符之间'),
  body('content').trim().isLength({ min: 1 }).withMessage('内容不能为空'),
  body('tag').optional().trim().isLength({ max: 50 }).withMessage('标签长度不能超过50字符')
], async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ errors: errors.array() });
  }

  const { title, content, tag = '生活随笔' } = req.body;
  const sanitizedContent = DOMPurifyInstance.sanitize(content);
  if (!title?.trim() || !sanitizedContent?.trim())
    return res.status(400).json({ error: '标题和内容不能为空' });

  const summary = sanitizedContent.replace(/\n/g, ' ').slice(0, 60) + '……';
  const now = new Date().toLocaleString('zh-CN');

  const result = stmts.insertPost.run({
    title: title.trim(), content: sanitizedContent.trim(), summary, tag,
    cover: null, created_at: now, updated_at: now
  });
  const postId = result.lastInsertRowid;

  // 插入 media（优先上传到 Cloudinary CDN）
  const mediaList = [];
  for (const f of (req.files || [])) {
    const resourceType = f.mimetype.startsWith('video') ? 'video' : 'image';
    const cdnUrl = await uploadToCloudinary(f.path, resourceType);
    mediaList.push({
      type: resourceType,
      url: cdnUrl || `/uploads/${f.filename}`,
      name: f.originalname
    });
  }
  for (const m of mediaList) {
    stmts.insertMedia.run({ post_id: postId, type: m.type, url: m.url, name: m.name });
  }

  // 更新 cover
  const cover = mediaList.find(m => m.type === 'image')?.url || null;
  if (cover) {
    db.prepare('UPDATE posts SET cover = ? WHERE id = ?').run(cover, postId);
  }

  const post = stmts.getPostById.get(postId);
  const media = stmts.getMediaByPostId.all(postId);
  invalidatePostCache();
  res.status(201).json({ ...post, media: JSON.stringify(media) });
});

// PUT /api/posts/:id（需要认证）
app.put('/api/posts/:id', authMiddleware, upload.array('files', 20), [
  body('title').optional().trim().isLength({ min: 1, max: 200 }).withMessage('标题长度应在1-200字符之间'),
  body('content').optional().trim().isLength({ min: 1 }).withMessage('内容不能为空'),
  body('tag').optional().trim().isLength({ max: 50 }).withMessage('标签长度不能超过50字符')
], async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ errors: errors.array() });
  }

  const id = Number(req.params.id);
  const existing = stmts.getPostById.get(id);
  if (!existing) return res.status(404).json({ error: '文章不存在' });

  const { title, content, tag } = req.body;
  const newContent = content ? DOMPurifyInstance.sanitize(content) : existing.content;

  // 新上传的 media（优先上传到 Cloudinary CDN）
  const newMedia = [];
  for (const f of (req.files || [])) {
    const resourceType = f.mimetype.startsWith('video') ? 'video' : 'image';
    const cdnUrl = await uploadToCloudinary(f.path, resourceType);
    newMedia.push({
      type: resourceType,
      url: cdnUrl || `/uploads/${f.filename}`,
      name: f.originalname
    });
  }
  for (const m of newMedia) {
    stmts.insertMedia.run({ post_id: id, type: m.type, url: m.url, name: m.name });
  }

  const allMedia = stmts.getMediaByPostId.all(id);
  const cover = allMedia.find(m => m.type === 'image')?.url || existing.cover;

  stmts.updatePost.run({
    id,
    title: title || existing.title,
    content: newContent,
    summary: newContent.replace(/\n/g, ' ').slice(0, 60) + '……',
    tag: tag || existing.tag,
    cover,
    updated_at: new Date().toLocaleString('zh-CN')
  });

  const updated = stmts.getPostById.get(id);
  const media = stmts.getMediaByPostId.all(id);
  invalidatePostCache();
  res.json({ ...updated, media: JSON.stringify(media) });
});

// DELETE /api/posts/:id（需要认证 - 软删除）
app.delete('/api/posts/:id', authMiddleware, (req, res) => {
  const id = Number(req.params.id);
  const post = stmts.getPostById.get(id);
  if (!post) return res.status(404).json({ error: '文章不存在' });

  // 删除关联的上传文件
  try {
    const mediaList = stmts.getMediaByPostId.all(id);
    mediaList.forEach(m => {
      const fp = path.join(__dirname, 'uploads', path.basename(m.url));
      if (fs.existsSync(fp)) fs.unlinkSync(fp);
    });
  } catch {}

  // 软删除
  stmts.softDeletePost.run(new Date().toISOString(), id);
  invalidatePostCache();
  res.json({ success: true });
});

// GET /api/tags
app.get('/api/tags', (req, res) => {
  const cacheKey = 'tags_all';
  if (cache.has(cacheKey)) return res.json(cache.get(cacheKey));
  const tags = stmts.getTags.all();
  cache.set(cacheKey, tags);
  res.json(tags);
});

// ── 辅助：解析 GROUP_CONCAT 的 media_str ──
function parseMediaStr(mediaStr) {
  if (!mediaStr) return [];
  return mediaStr.split('|||').filter(Boolean).map(item => {
    const [type, url, name] = item.split(':::');
    return { type, url, name: name || null };
  });
}

// ── 搜索辅助：关键词高亮 ──
function highlightText(text, query) {
  if (!text || !query) return text;
  const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`(${escaped})`, 'gi');
  return text.replace(re, '<mark>$1</mark>');
}

// ── 搜索辅助：加权评分（标题 x3，摘要 x2，内容 x1）──
function scorePost(post, queryLower) {
  let score = 0;
  const titleLower = (post.title || '').toLowerCase();
  const summaryLower = (post.summary || '').toLowerCase();
  const contentLower = (post.content || '').toLowerCase();
  // 完全匹配标题给最高分
  if (titleLower === queryLower) score += 100;
  // 标题包含查询词
  if (titleLower.includes(queryLower)) score += 30;
  // 统计出现次数
  const titleCount = (titleLower.split(queryLower).length - 1);
  const summaryCount = (summaryLower.split(queryLower).length - 1);
  const contentCount = (contentLower.split(queryLower).length - 1);
  score += titleCount * 3 + summaryCount * 2 + contentCount * 1;
  return score;
}

// GET /api/search（加权排序 + 关键词高亮）
app.get('/api/search', (req, res) => {
  const { q, page = 1, limit = 10 } = req.query;
  if (!q || q.trim().length < 1) {
    return res.status(400).json({ error: '请输入搜索关键词' });
  }
  const pageNum = Math.max(1, Number(page));
  const limitNum = Math.max(1, Math.min(100, Number(limit)));
  const query = q.trim();
  const cacheKey = `search_${query.toLowerCase()}_${pageNum}_${limitNum}`;
  if (cache.has(cacheKey)) {
    return res.json(cache.get(cacheKey));
  }

  // 使用 FTS5 搜索（trigram 需 3+ 字符），短查询回退到 LIKE
  let all;
  if (query.length >= 3) {
    const ftsQuery = query.replace(/['"]/g, '');
    try {
      all = stmts.searchFTS.all(ftsQuery);
    } catch {
      const likeQuery = `%${query}%`;
      all = db.prepare('SELECT * FROM posts WHERE deleted_at IS NULL AND (title LIKE ? OR content LIKE ?) ORDER BY id DESC')
        .all(likeQuery, likeQuery);
    }
  } else {
    const likeQuery = `%${query}%`;
    all = db.prepare('SELECT * FROM posts WHERE deleted_at IS NULL AND (title LIKE ? OR content LIKE ?) ORDER BY id DESC')
      .all(likeQuery, likeQuery);
  }

  // 加权排序
  const queryLower = query.toLowerCase();
  all.sort((a, b) => scorePost(b, queryLower) - scorePost(a, queryLower));

  const total = all.length;
  const pages = Math.ceil(total / limitNum);
  const pagedPosts = all.slice((pageNum - 1) * limitNum, pageNum * limitNum);

  // 批量获取当前页文章的 media（消除 N+1）
  const ids = pagedPosts.map(p => p.id);
  const mediaMap = {};
  if (ids.length > 0) {
    const placeholders = ids.map(() => '?').join(',');
    const mediaRows = db.prepare(`SELECT * FROM media WHERE post_id IN (${placeholders})`).all(...ids);
    for (const m of mediaRows) {
      (mediaMap[m.post_id] || (mediaMap[m.post_id] = [])).push(m);
    }
  }

  const posts = pagedPosts.map(p => ({
    ...p,
    media: JSON.stringify(mediaMap[p.id] || []),
    highlightTitle: highlightText(p.title, query),
    highlightSummary: highlightText(p.summary || p.content.slice(0, 140), query)
  }));

  const result = { posts, total, page: pageNum, pages, query: q };
  cache.set(cacheKey, result);
  res.json(result);
});

// GET /api/search/suggest（搜索建议 / 自动补全）
app.get('/api/search/suggest', (req, res) => {
  const { q } = req.query;
  if (!q || q.trim().length < 1) {
    return res.json([]);
  }
  const query = q.trim();
  const cacheKey = `suggest_${query.toLowerCase()}`;
  if (cache.has(cacheKey)) {
    return res.json(cache.get(cacheKey));
  }

  const likeQuery = `%${query}%`;
  // 优先匹配标题，最多返回 8 条
  const rows = db.prepare(
    'SELECT id, title, tag FROM posts WHERE deleted_at IS NULL AND title LIKE ? ORDER BY id DESC LIMIT 8'
  ).all(likeQuery);

  const suggestions = rows.map(r => ({
    id: r.id,
    title: r.title,
    tag: r.tag,
    highlightTitle: highlightText(r.title, query)
  }));

  cache.set(cacheKey, suggestions);
  res.json(suggestions);
});

// POST /api/subscribe
app.post('/api/subscribe', [
  body('email').isEmail().normalizeEmail().withMessage('请输入有效的邮箱地址')
], async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ error: errors.array()[0].msg });
  }

  const email = req.body.email.toLowerCase();
  const existing = stmts.getSubscriberByEmail.get(email);
  const pending = stmts.getPendingByEmail.get(email);

  if (existing) {
    return res.status(400).json({ error: '该邮箱已订阅' });
  }
  if (pending) {
    return res.status(200).json({ message: '已发送确认邮件，请查收您的邮箱（可能在垃圾邮箱）' });
  }

  const token = Buffer.from(`${email}:${Date.now()}:${Math.random()}`).toString('base64');
  const expiresAt = Date.now() + 24 * 60 * 60 * 1000;

  stmts.insertPending.run({ email, token, expires_at: expiresAt, requested_at: new Date().toISOString() });

  try {
    const baseUrl = process.env.FRONTEND_URL || 'http://localhost:3000';
    const confirmationUrl = `${baseUrl}/api/confirm?email=${encodeURIComponent(email)}&token=${encodeURIComponent(token)}`;
    const unsubscribeUrl = `${baseUrl}/unsubscribe?email=${encodeURIComponent(email)}`;

    const mailOptions = {
      from: `"静思日记" <${process.env.EMAIL_USER}>`,
      to: email,
      subject: '请确认订阅静思日记',
      html: emailTemplate.confirmSubscription(confirmationUrl, unsubscribeUrl)
    };

    await transporter.sendMail(mailOptions);
    logger.info(`订阅确认邮件发送成功: ${email}`);
    res.json({ message: '已发送确认邮件，请查收（可能在垃圾邮箱）' });
  } catch (error) {
    logger.error(`订阅发送失败: ${error.message}`, error);
    console.error('订阅发送失败: ', error);
    stmts.deletePendingByEmail.run(email);
    res.status(500).json({ error: '订阅请求失败，请稍后再试', detail: error.message });
  }
});

// GET /api/confirm
app.get('/api/confirm', (req, res) => {
  const { email, token } = req.query;
  if (!email || !token) {
    return res.status(400).json({ error: '缺少参数' });
  }

  const pending = stmts.getPendingByEmail.get(email);
  if (!pending) {
    return res.status(404).json({ error: '订阅请求不存在或已过期' });
  }
  if (pending.token !== token || Date.now() > pending.expires_at) {
    stmts.deletePendingByEmail.run(email);
    return res.status(400).json({ error: '确认链接无效或已过期，请重新订阅' });
  }

  if (!stmts.getSubscriberByEmail.get(email)) {
    const unsubToken = crypto.randomBytes(32).toString('hex');
    stmts.insertSubscriber.run({
      email,
      confirmed: 1,
      subscribed_at: new Date().toISOString(),
      confirmed_at: new Date().toISOString(),
      unsubscribe_token: unsubToken
    });
  }
  stmts.deletePendingByEmail.run(email);

  logger.info(`订阅确认成功: ${email}`);
  return res.send(`订阅成功！${email} 已加入我们的静思日记更新列表。`);
});

// POST /api/newsletter（需要认证 - 异步队列）
app.post('/api/newsletter', authMiddleware, [
  body('subject').trim().isLength({ min: 1 }).withMessage('主题不能为空'),
  body('content').trim().isLength({ min: 1 }).withMessage('内容不能为空')
], (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ error: errors.array()[0].msg });
  }

  // 频率限制：每天最多 1 次群发
  if (!emailQueue.canSendBulkToday('newsletter')) {
    return res.status(429).json({ error: '今日已群发过邮件，每天最多 1 次群发' });
  }

  const { subject, content } = req.body;
  const subscribers = stmts.getSubscribers.all();
  if (!subscribers.length) {
    return res.status(400).json({ error: '目前没有订阅用户' });
  }

  const baseUrl = process.env.FRONTEND_URL || 'http://localhost:3000';
  const jobs = subscribers.map(sub => {
    const unsubUrl = `${baseUrl}/unsubscribe?token=${sub.unsubscribe_token}`;
    return {
      to: sub.email,
      subject,
      html: emailTemplate.newsletter(subject, content, unsubUrl),
    };
  });

  const batchId = emailQueue.createBatch(jobs, 'newsletter');
  logger.info(`Newsletter 群发任务已创建: ${batchId}, 共 ${subscribers.length} 封`);
  res.json({
    message: `群发任务已提交，共 ${subscribers.length} 封邮件正在后台发送`,
    batchId,
    total: subscribers.length
  });
});

// POST /api/send-updates（需要认证 - 异步队列）
app.post('/api/send-updates', authMiddleware, [
  body('id').isInt({ min: 1 }).withMessage('文章id必须是正整数')
], (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ error: errors.array()[0].msg });
  }

  // 频率限制：每天最多 1 次群发
  if (!emailQueue.canSendBulkToday('send-updates')) {
    return res.status(429).json({ error: '今日已推送过文章，每天最多 1 次群发' });
  }

  const postId = Number(req.body.id);
  const post = stmts.getPostById.get(postId);
  if (!post) {
    return res.status(404).json({ error: '文章未找到' });
  }

  const subscribers = stmts.getSubscribers.all();
  if (!subscribers.length) {
    return res.status(400).json({ error: '暂无订阅者' });
  }

  const baseUrl = process.env.FRONTEND_URL || 'http://localhost:3000';
  const postUrl = `${baseUrl}/post/${post.id}`;
  const subject = `静思日记：新文章《${post.title}》发布`;

  const jobs = subscribers.map(sub => {
    const unsubUrl = `${baseUrl}/unsubscribe?token=${sub.unsubscribe_token}`;
    return {
      to: sub.email,
      subject,
      html: emailTemplate.newPostNotification(post, postUrl, unsubUrl),
    };
  });

  const batchId = emailQueue.createBatch(jobs, 'send-updates');
  logger.info(`文章推送任务已创建: ${batchId}, 文章 ${post.id}, 共 ${subscribers.length} 封`);
  res.json({
    message: `推送任务已提交，共 ${subscribers.length} 封邮件正在后台发送`,
    batchId,
    total: subscribers.length
  });
});

// GET /api/subscribers（需要认证）
app.get('/api/subscribers', authMiddleware, (req, res) => {
  const subscribers = stmts.getAllSubscribers.all();
  const pending = stmts.getAllPending.all();
  res.json({ total: subscribers.length, pending: pending.length, subscribers });
});

// GET /api/send-status — 邮件发送状态追踪
app.get('/api/send-status', (req, res) => {
  const { batchId } = req.query;

  if (batchId) {
    const status = emailQueue.getBatchStatus(batchId);
    if (!status) return res.status(404).json({ error: '未找到该批次' });
    return res.json(status);
  }

  // 无 batchId 时返回最近 10 个批次
  const recent = emailQueue.getRecentBatches(10);
  res.json({ batches: recent });
});

// POST /api/unsubscribe — 支持 token 或 email 退订
app.post('/api/unsubscribe', (req, res) => {
  const { email, token } = req.body;

  // 优先通过 token 退订（安全）
  if (token) {
    const sub = stmts.getSubscriberByToken.get(token);
    if (sub) {
      stmts.deletePendingByEmail.run(sub.email);
      stmts.deleteSubscriberByToken.run(token);
      logger.info(`退订成功 (token): ${sub.email}`);
      return res.json({ message: '退订成功，您将不再收到邮件。' });
    }
    return res.status(404).json({ error: '退订链接无效或已过期' });
  }

  // 兼容旧的 email 方式
  if (email) {
    stmts.deletePendingByEmail.run(email);
    const result = stmts.deleteSubscriberByEmail.run(email);
    if (result.changes > 0) {
      logger.info(`退订成功: ${email}`);
      return res.json({ message: '退订成功，您将不再收到邮件。' });
    }
    return res.status(404).json({ error: '未找到该邮箱的订阅记录' });
  }

  return res.status(400).json({ error: '请提供退订 token 或邮箱地址' });
});

// GET /api/unsubscribe — 通过 token 直接退订（点击链接）
app.get('/api/unsubscribe', (req, res) => {
  const { token } = req.query;
  if (!token) {
    return res.redirect('/unsubscribe');
  }

  const sub = stmts.getSubscriberByToken.get(token);
  if (sub) {
    stmts.deletePendingByEmail.run(sub.email);
    stmts.deleteSubscriberByToken.run(token);
    logger.info(`退订成功 (GET token): ${sub.email}`);
    return res.send(`退订成功！${sub.email} 已从静思日记的订阅列表中移除。`);
  }
  return res.status(404).send('退订链接无效或已过期。');
});

// POST /api/backup（需要认证）
app.post('/api/backup', authMiddleware, (req, res) => {
  try {
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    const backupPath = `backups/backup-${timestamp}.db`;
    if (!fs.existsSync('backups')) fs.mkdirSync('backups');
    db.backup(backupPath).then(() => {
      logger.info(`备份创建: ${backupPath}`);
      res.json({ message: '备份成功', path: backupPath });
    }).catch(err => {
      logger.error(`备份失败: ${err.message}`);
      res.status(500).json({ error: '备份失败' });
    });
  } catch (error) {
    logger.error(`备份失败: ${error.message}`);
    res.status(500).json({ error: '备份失败' });
  }
});

// POST /api/restore（需要认证）
app.post('/api/restore', authMiddleware, (req, res) => {
  const { backupPath } = req.body;
  if (!backupPath || !fs.existsSync(backupPath)) {
    return res.status(400).json({ error: '备份文件不存在' });
  }
  // 仅允许 backups/ 目录下的 .db 文件
  const resolved = path.resolve(backupPath);
  const backupsDir = path.resolve('backups');
  if (!resolved.startsWith(backupsDir) || !resolved.endsWith('.db')) {
    return res.status(400).json({ error: '无效的备份文件路径' });
  }
  try {
    const Database = require('better-sqlite3');
    const backupDb = new Database(resolved, { readonly: true });
    // 将备份数据恢复到主库
    const tables = ['posts', 'media', 'subscribers', 'pending_subscribers', 'send_failures', 'app_state'];
    const restoreTx = db.transaction(() => {
      for (const table of tables) {
        db.exec(`DELETE FROM ${table}`);
        const rows = backupDb.prepare(`SELECT * FROM ${table}`).all();
        if (rows.length === 0) continue;
        const cols = Object.keys(rows[0]);
        const placeholders = cols.map(() => '?').join(', ');
        const insertStmt = db.prepare(`INSERT INTO ${table} (${cols.join(', ')}) VALUES (${placeholders})`);
        for (const row of rows) {
          insertStmt.run(...cols.map(c => row[c]));
        }
      }
    });
    restoreTx();
    backupDb.close();
    logger.info(`恢复成功: ${backupPath}`);
    res.json({ message: '恢复成功' });
  } catch (error) {
    logger.error(`恢复失败: ${error.message}`);
    res.status(500).json({ error: '恢复失败' });
  }
});

// ── SEO：robots.txt ─────────────────────────────
app.get('/robots.txt', (req, res) => {
  const baseUrl = process.env.FRONTEND_URL || `http://localhost:${PORT}`;
  res.type('text/plain').send(
    `User-agent: *\nAllow: /\nDisallow: /api/\nDisallow: /login\nSitemap: ${baseUrl}/sitemap.xml\n`
  );
});

// ── SEO：RSS 订阅源 ────────────────────────────
app.get('/feed.xml', (req, res) => {
  const baseUrl = process.env.FRONTEND_URL || `http://localhost:${PORT}`;
  const posts = stmts.getPostsPaged.all(20, 0);
  let rss = '<?xml version="1.0" encoding="UTF-8"?>\n';
  rss += '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">\n<channel>\n';
  rss += `  <title>静思日记</title>\n  <link>${baseUrl}</link>\n`;
  rss += `  <description>一个写字的人的角落，记录生活点滴</description>\n  <language>zh-cn</language>\n`;
  rss += `  <atom:link href="${baseUrl}/feed.xml" rel="self" type="application/rss+xml"/>\n`;
  for (const p of posts) {
    const link = `${baseUrl}/post/${p.id}`;
    rss += `  <item>\n    <title>${p.title.replace(/&/g,'&amp;').replace(/</g,'&lt;')}</title>\n`;
    rss += `    <link>${link}</link>\n    <guid>${link}</guid>\n`;
    rss += `    <description>${(p.summary || '').replace(/&/g,'&amp;').replace(/</g,'&lt;')}</description>\n`;
    rss += `    <category>${p.tag}</category>\n`;
    rss += `    <pubDate>${new Date(p.created_at).toUTCString()}</pubDate>\n  </item>\n`;
  }
  rss += '</channel>\n</rss>';
  res.type('application/rss+xml').send(rss);
});

// ── SEO：sitemap.xml 自动生成 ───────────────────
app.get('/sitemap.xml', (req, res) => {
  const baseUrl = process.env.FRONTEND_URL || `http://localhost:${PORT}`;
  const posts = stmts.getPosts.all();
  let xml = '<?xml version="1.0" encoding="UTF-8"?>\n';
  xml += '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n';

  // 静态页面
  const staticPages = [
    { loc: '/', priority: '1.0', changefreq: 'daily' },
    { loc: '/posts', priority: '0.8', changefreq: 'daily' },
    { loc: '/about', priority: '0.5', changefreq: 'monthly' },
    { loc: '/subscribe', priority: '0.3', changefreq: 'yearly' }
  ];
  for (const p of staticPages) {
    xml += `  <url><loc>${baseUrl}${p.loc}</loc><changefreq>${p.changefreq}</changefreq><priority>${p.priority}</priority></url>\n`;
  }

  // 文章页面
  for (const post of posts) {
    const lastmod = (post.updated_at || post.created_at || '').replace(/\//g, '-');
    xml += `  <url><loc>${baseUrl}/post/${post.id}</loc><lastmod>${lastmod}</lastmod><changefreq>monthly</changefreq><priority>0.7</priority></url>\n`;
  }

  xml += '</urlset>';
  res.type('application/xml').send(xml);
});

// ── 页面路由 ────────────────────────────────────
app.get('/', (req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));
app.get('/posts', (req, res) => res.sendFile(path.join(__dirname, 'public', 'posts.html')));
app.get('/about', (req, res) => res.sendFile(path.join(__dirname, 'public', 'about.html')));
app.get('/subscribe', (req, res) => res.sendFile(path.join(__dirname, 'public', 'subscribe.html')));
app.get('/unsubscribe', (req, res) => res.sendFile(path.join(__dirname, 'public', 'unsubscribe.html')));
app.get('/login', (req, res) => res.sendFile(path.join(__dirname, 'public', 'login.html')));
app.get('/post/:id', (req, res) => {
  const baseUrl = process.env.FRONTEND_URL || `http://localhost:${PORT}`;
  const postId = Number(req.params.id);
  const post = stmts.getPostById.get(postId);

  let html = fs.readFileSync(path.join(__dirname, 'public', 'post.html'), 'utf-8');
  if (post) {
    const desc = (post.summary || post.content.slice(0, 160)).replace(/[<>"]/g, '');
    const titleEsc = post.title.replace(/[<>"]/g, '');
    const postUrl = `${baseUrl}/post/${post.id}`;
    html = html
      .replace(/<title id="page-title">.*?<\/title>/, `<title id="page-title">${titleEsc} - 静思日记</title>`)
      .replace(/<meta name="description" id="meta-desc"[^>]*>/, `<meta name="description" id="meta-desc" content="${desc}">`)
      .replace(/<meta property="og:title" id="og-title"[^>]*>/, `<meta property="og:title" id="og-title" content="${titleEsc}">`)
      .replace(/<meta property="og:description" id="og-desc"[^>]*>/, `<meta property="og:description" id="og-desc" content="${desc}">`)
      .replace(/<meta property="og:url" id="og-url"[^>]*>/, `<meta property="og:url" id="og-url" content="${postUrl}">`)
      .replace(/<meta property="og:image" id="og-image"[^>]*>/, `<meta property="og:image" id="og-image" content="${post.cover || ''}">`);
  }
  res.type('html').send(html);
});
app.get('*', (req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));

// ── 定时备份（每天凌晨 3 点，保留最近 7 天）──────────
const BACKUP_DIR = path.join(__dirname, 'backups');
if (!fs.existsSync(BACKUP_DIR)) fs.mkdirSync(BACKUP_DIR);

cron.schedule('0 3 * * *', () => {
  try {
    const stamp = new Date().toISOString().slice(0, 10); // YYYY-MM-DD
    const dest = path.join(BACKUP_DIR, `data-${stamp}.db`);
    fs.copyFileSync(DB_PATH, dest);
    logger.info(`数据库备份成功: ${dest}`);

    // 清理超过 7 天的备份
    const files = fs.readdirSync(BACKUP_DIR)
      .filter(f => f.startsWith('data-') && f.endsWith('.db'))
      .sort();
    while (files.length > 7) {
      const old = files.shift();
      fs.unlinkSync(path.join(BACKUP_DIR, old));
      logger.info(`已删除过期备份: ${old}`);
    }
  } catch (err) {
    logger.error(`数据库备份失败: ${err.message}`);
  }
});
logger.info('定时备份任务已注册（每天 03:00）');

// ── 全局错误处理 ────────────────────────────────
process.on('uncaughtException', (err) => {
  Sentry.captureException(err);
  logger.error(`uncaughtException: ${err.message}\n${err.stack}`);
  // 给日志写入时间，然后退出
  setTimeout(() => process.exit(1), 1000);
});

process.on('unhandledRejection', (reason) => {
  Sentry.captureException(reason instanceof Error ? reason : new Error(String(reason)));
  logger.error(`unhandledRejection: ${reason}`);
});

// ── 启动 & 优雅关闭 ─────────────────────────────
const server = app.listen(PORT, () => {
  console.log(`\n✦ 静思日记 已启动`);
  console.log(`✦ 访问地址: http://localhost:${PORT}\n`);
});

function gracefulShutdown(signal) {
  logger.info(`收到 ${signal} 信号，正在优雅关闭…`);
  server.close(() => {
    logger.info('HTTP 服务已关闭');
    try { db.close(); logger.info('数据库连接已关闭'); } catch {}
    process.exit(0);
  });
  // 10 秒后强制退出
  setTimeout(() => {
    logger.error('优雅关闭超时，强制退出');
    process.exit(1);
  }, 10000);
}

process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));