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
const { Readable } = require('stream');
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
const cloudinary = require('cloudinary').v2;

// 修复中文文件名乱码：仅在检测到疑似 mojibake 时才做 latin1 -> utf8
function fixOriginalName(file) {
  const original = file?.originalname || '';
  if (!original) return '';

  const hasCJK = (s) => /[\u4e00-\u9fff]/.test(s);
  if (hasCJK(original)) return original;

  try {
    const decoded = Buffer.from(original, 'latin1').toString('utf8');
    if (hasCJK(decoded) && !decoded.includes('�')) return decoded;
  } catch {}

  return original;
}
const { execFile } = require('child_process');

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

function toClientMediaUrl(url) {
  if (!url) return url;
  if (/^https:\/\/res\.cloudinary\.com\//i.test(url)) {
    return `/api/media-proxy?u=${encodeURIComponent(url)}`;
  }
  return url;
}

// ── ffmpeg 视频缩略图 ──────────────────────────────
const FFMPEG_PATH = path.join(__dirname, 'ffmpeg-master-latest-win64-gpl-shared', 'bin', 'ffmpeg.exe');
const ffmpegAvailable = fs.existsSync(FFMPEG_PATH);
if (ffmpegAvailable) console.log('🎬 ffmpeg 已就绪');

function generateVideoThumbnail(videoPath) {
  return new Promise((resolve) => {
    if (!ffmpegAvailable) return resolve(null);
    const thumbPath = videoPath.replace(/\.[^.]+$/, '_thumb.jpg');
    execFile(FFMPEG_PATH, [
      '-i', videoPath,
      '-ss', '00:00:01',
      '-vframes', '1',
      '-vf', 'scale=480:-1',
      '-q:v', '6',
      '-y', thumbPath
    ], { timeout: 15000 }, (err) => {
      if (err || !fs.existsSync(thumbPath)) return resolve(null);
      resolve(thumbPath);
    });
  });
}

// 将视频转为浏览器兼容编码（H.264 + AAC），减少“黑屏仅播放器”的情况
function transcodeVideoForWeb(inputPath) {
  return new Promise((resolve) => {
    if (!ffmpegAvailable) return resolve(inputPath);

    const outputPath = inputPath.replace(/\.[^.]+$/, '_web.mp4');
    execFile(FFMPEG_PATH, [
      '-i', inputPath,
      '-c:v', 'libx264',
      '-preset', 'veryfast',
      '-crf', '23',
      '-pix_fmt', 'yuv420p',
      '-c:a', 'aac',
      '-b:a', '128k',
      '-movflags', '+faststart',
      '-y', outputPath
    ], { timeout: 120000 }, (err) => {
      if (err || !fs.existsSync(outputPath)) return resolve(inputPath);
      fs.unlink(inputPath, () => {});
      resolve(outputPath);
    });
  });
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

// Railway / 反向代理环境下信任一层代理，让 req.ip 取到真实客户端 IP
app.set('trust proxy', 1);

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
const { db, stmts, insertSeedData, seedAdminUser, DB_PATH } = require('./database');

// 写入示例数据（仅空表时）
insertSeedData();

// 管理员账号 seed
seedAdminUser();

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
      imgSrc: ["'self'", "data:", "blob:", "https://res.cloudinary.com"],
      fontSrc: ["'self'", "https://fonts.gstatic.com", "https://cdn.jsdelivr.net"],
      mediaSrc: ["'self'", "https://res.cloudinary.com"],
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
// 拦截不存在的旧路由，防止垃圾请求消耗限流配额
app.use('/api/subscribe', (req, res) => res.status(404).json({ error: 'Not found' }));
app.use('/api/newsletter', (req, res) => res.status(404).json({ error: 'Not found' }));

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
// authMiddleware: 验证登录态（所有已登录用户可通过）
const authMiddleware = (req, res, next) => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: '未登录，请先登录' });
  }
  const token = authHeader.split(' ')[1];
  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    req.user = decoded;
    // 向后兼容：旧代码中 req.admin 仍可用
    req.admin = decoded;
    next();
  } catch (err) {
    return res.status(401).json({ error: '登录已过期，请重新登录' });
  }
};

// adminMiddleware: 验证管理员权限（必须是 admin 角色）
const adminMiddleware = (req, res, next) => {
  authMiddleware(req, res, () => {
    if (req.user.role !== 'admin') {
      return res.status(403).json({ error: '权限不足，仅管理员可操作' });
    }
    next();
  });
};

// ── 文件上传 ────────────────────────────────────
const IMAGE_MIME_TYPES = new Set([
  'image/jpeg', 'image/jpg', 'image/pjpeg', 'image/png', 'image/gif', 'image/webp', 'image/avif'
]);
const VIDEO_MIME_TYPES = new Set([
  'video/mp4', 'video/webm', 'video/quicktime', 'video/x-msvideo', 'video/x-matroska', 'application/mp4'
]);
const AUDIO_MIME_TYPES = new Set([
  'audio/mpeg', 'audio/mp3', 'audio/wav', 'audio/flac', 'audio/aac', 'audio/ogg',
  'audio/mp4', 'audio/x-m4a', 'audio/aiff', 'audio/opus', 'audio/webm'
]);

const IMAGE_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.gif', '.webp', '.avif']);
const VIDEO_EXTENSIONS = new Set(['.mp4', '.webm', '.mov', '.m4v', '.avi', '.mkv']);
const AUDIO_EXTENSIONS = new Set(['.mp3', '.wav', '.flac', '.aac', '.ogg', '.m4a', '.aiff', '.opus']);

function getFileExt(file) {
  return path.extname(file?.originalname || '').toLowerCase();
}

function isImageFile(file) {
  const ext = getFileExt(file);
  return IMAGE_MIME_TYPES.has(file.mimetype) || IMAGE_EXTENSIONS.has(ext);
}

function isVideoFile(file) {
  const ext = getFileExt(file);
  return VIDEO_MIME_TYPES.has(file.mimetype) || VIDEO_EXTENSIONS.has(ext);
}

function isAudioFile(file) {
  const ext = getFileExt(file);
  return AUDIO_MIME_TYPES.has(file.mimetype) || AUDIO_EXTENSIONS.has(ext);
}

const ALLOWED_MIMETYPES = new Set([
  ...IMAGE_MIME_TYPES,
  ...VIDEO_MIME_TYPES,
  ...AUDIO_MIME_TYPES,
  'application/octet-stream'
]);

// 根据文件类型决定存放子目录
function getUploadSubdir(file, fieldname) {
  if (fieldname === 'cover') return 'uploads/covers';
  if (isVideoFile(file)) return 'uploads/videos';
  if (isAudioFile(file)) return 'uploads/music';
  return 'uploads/images';
}

const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    const subdir = getUploadSubdir(file, file.fieldname);
    fs.mkdirSync(subdir, { recursive: true });
    cb(null, subdir);
  },
  filename: (req, file, cb) => {
    const hash = crypto.randomBytes(16).toString('hex');
    const ext = path.extname(file.originalname).toLowerCase();
    // 只保留安全的扩展名字符
    const safeExt = ext.replace(/[^a-z0-9.]/gi, '');
    cb(null, `${Date.now()}-${hash}${safeExt}`);
  }
});

const fileFilter = (req, file, cb) => {
  const byMime = ALLOWED_MIMETYPES.has(file.mimetype);
  const byExt = isImageFile(file) || isVideoFile(file) || isAudioFile(file);

  if (byMime || byExt) {
    cb(null, true);
  } else {
    cb(new Error(`不允许的文件类型: ${file.mimetype}，请上传常见图片（jpg/png/webp）、视频（mp4/webm/mov）或音频（mp3/wav/m4a 等）`), false);
  }
};

const upload = multer({
  storage,
  fileFilter,
  limits: {
    fileSize: 100 * 1024 * 1024,   // 单个文件最大 100MB（视频可能较大）
    files: 20,
    fieldSize: 50 * 1024 * 1024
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

// POST /api/login（统一登录：管理员 + 普通用户）
app.post('/api/login', loginLimiter, [
  body('email').trim().notEmpty().withMessage('邮箱不能为空'),
  body('password').trim().notEmpty().withMessage('密码不能为空')
], async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ error: errors.array()[0].msg });
  }

  const { email, password } = req.body;

  // 从 users 表查询用户
  const user = stmts.getUserByEmail.get(email);
  if (!user || !bcrypt.compareSync(password, user.password_hash)) {
    logger.warn(`登录失败: ${email}`);
    return res.status(401).json({ error: '邮箱或密码错误' });
  }

  const token = jwt.sign(
    { userId: user.id, email: user.email, role: user.role },
    process.env.JWT_SECRET,
    { expiresIn: '24h' }
  );
  logger.info(`${user.role === 'admin' ? '管理员' : '用户'}登录成功: ${user.email}`);
  res.json({
    token,
    expiresIn: 86400,
    user: { id: user.id, email: user.email, nickname: user.nickname, role: user.role, avatar: user.avatar }
  });
});

// ── 验证码限流 ──────────────────────────────────
const codeLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,  // 1 小时
  max: isDev ? 50 : 10,
  message: { error: '验证码发送过于频繁，请稍后再试' },
  keyGenerator: (req) => req.ip,
  standardHeaders: true,
  legacyHeaders: false
});

// POST /api/send-code（发送注册/重置验证码）
app.post('/api/send-code', codeLimiter, [
  body('email').isEmail().normalizeEmail().withMessage('请输入有效的邮箱地址'),
  body('type').optional().isIn(['register', 'reset']).withMessage('无效的验证码类型')
], async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ error: errors.array()[0].msg });
  }

  const email = req.body.email.toLowerCase();
  const type = req.body.type || 'register';

  // 注册时检查邮箱是否已被注册
  if (type === 'register') {
    const existingUser = stmts.getUserByEmail.get(email);
    if (existingUser) {
      return res.status(400).json({ error: '该邮箱已注册，请直接登录' });
    }
  }

  // 重置密码时检查邮箱是否存在
  if (type === 'reset') {
    const existingUser = stmts.getUserByEmail.get(email);
    if (!existingUser) {
      return res.status(400).json({ error: '该邮箱尚未注册' });
    }
  }

  // 检查 60 秒内是否已发过
  const latest = stmts.getLatestVerifyCode.get(email, type);
  if (latest) {
    const createdAt = new Date(latest.created_at).getTime();
    if (Date.now() - createdAt < 60 * 1000) {
      return res.status(429).json({ error: '请 60 秒后再次发送' });
    }
  }

  // 生成 6 位验证码
  const code = String(Math.floor(100000 + Math.random() * 900000));
  const expiresAt = new Date(Date.now() + 5 * 60 * 1000).toISOString();
  const now = new Date().toISOString();

  stmts.insertVerifyCode.run({ email, code, type, expires_at: expiresAt, created_at: now });

  // 发送邮件
  try {
    const typeText = type === 'register' ? '注册' : '重置密码';
    await transporter.sendMail({
      from: `"静思日记" <${process.env.EMAIL_USER}>`,
      to: email,
      subject: `静思日记 — ${typeText}验证码`,
      html: `
        <div style="max-width:420px;margin:0 auto;padding:24px;font-family:'PingFang SC','Microsoft YaHei',sans-serif;color:#2c2820;">
          <h2 style="font-size:1.3rem;margin-bottom:8px;">静思日记</h2>
          <p style="color:#7a7060;font-size:0.9rem;margin-bottom:20px;">您的${typeText}验证码</p>
          <div style="background:#fdfaf4;border:1px solid #e8e0d0;border-radius:12px;padding:24px;text-align:center;margin-bottom:20px;">
            <span style="font-size:2rem;font-weight:700;letter-spacing:0.3em;color:#b8956a;">${code}</span>
          </div>
          <p style="font-size:0.82rem;color:#7a7060;">验证码 5 分钟内有效，请勿泄露给他人。</p>
          <p style="font-size:0.78rem;color:#b0a898;margin-top:16px;">如果这不是您本人的操作，请忽略此邮件。</p>
        </div>
      `
    });
    logger.info(`验证码发送成功: ${email} (${type})`);
    res.json({ message: '验证码已发送，请查收邮箱' });
  } catch (err) {
    logger.error(`验证码发送失败: ${err.message}`);
    res.status(500).json({ error: '验证码发送失败，请稍后重试' });
  }
});

// POST /api/register（邮箱 + 验证码 + 密码注册）
app.post('/api/register', writeLimiter, [
  body('email').isEmail().normalizeEmail().withMessage('请输入有效的邮箱地址'),
  body('code').trim().isLength({ min: 6, max: 6 }).withMessage('验证码为 6 位数字'),
  body('password').isLength({ min: 6, max: 100 }).withMessage('密码长度 6-100 位')
], async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ error: errors.array()[0].msg });
  }

  const { email, code, password } = req.body;
  const emailLower = email.toLowerCase();

  // 检查邮箱是否已注册
  const existingUser = stmts.getUserByEmail.get(emailLower);
  if (existingUser) {
    return res.status(400).json({ error: '该邮箱已注册' });
  }

  // 验证码校验
  const record = stmts.getLatestVerifyCode.get(emailLower, 'register');
  if (!record) {
    return res.status(400).json({ error: '请先获取验证码' });
  }
  if (record.code !== code) {
    return res.status(400).json({ error: '验证码错误' });
  }
  if (new Date(record.expires_at).getTime() < Date.now()) {
    return res.status(400).json({ error: '验证码已过期，请重新获取' });
  }

  // 标记验证码已使用
  stmts.markVerifyCodeUsed.run(record.id);

  // 创建用户
  const salt = bcrypt.genSaltSync(10);
  const passwordHash = bcrypt.hashSync(password, salt);
  const now = new Date().toISOString();

  const result = stmts.insertUser.run({
    email: emailLower,
    password_hash: passwordHash,
    nickname: emailLower.split('@')[0],
    role: 'user',
    created_at: now,
    updated_at: now,
  });

  const userId = result.lastInsertRowid;
  const token = jwt.sign(
    { userId, email: emailLower, role: 'user' },
    process.env.JWT_SECRET,
    { expiresIn: '24h' }
  );

  logger.info(`新用户注册: ${emailLower}`);
  res.status(201).json({
    token,
    expiresIn: 86400,
    user: { id: userId, email: emailLower, nickname: emailLower.split('@')[0], role: 'user', avatar: '' }
  });
});

// GET /api/user/profile（获取当前用户信息）
app.get('/api/user/profile', authMiddleware, (req, res) => {
  const user = stmts.getUserById.get(req.user.userId);
  if (!user) return res.status(404).json({ error: '用户不存在' });
  res.json(user);
});

// PUT /api/user/profile（修改昵称/头像）
app.put('/api/user/profile', authMiddleware, [
  body('nickname').optional().trim().isLength({ max: 30 }).withMessage('昵称最长 30 个字符'),
  body('avatar').optional().trim().isLength({ max: 500 }).withMessage('头像 URL 过长')
], (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ error: errors.array()[0].msg });
  }

  const user = stmts.getUserById.get(req.user.userId);
  if (!user) return res.status(404).json({ error: '用户不存在' });

  stmts.updateUserProfile.run({
    id: req.user.userId,
    nickname: req.body.nickname !== undefined ? req.body.nickname : user.nickname,
    avatar: req.body.avatar !== undefined ? req.body.avatar : user.avatar,
    updated_at: new Date().toISOString()
  });

  const updated = stmts.getUserById.get(req.user.userId);
  res.json(updated);
});

// PUT /api/user/password（修改密码）
app.put('/api/user/password', authMiddleware, (req, res) => {
  const { oldPassword, newPassword } = req.body;
  if (!oldPassword || !newPassword) {
    return res.status(400).json({ error: '请填写完整' });
  }
  if (newPassword.length < 6) {
    return res.status(400).json({ error: '新密码至少 6 位' });
  }

  const user = stmts.getUserByIdWithPassword.get(req.user.userId);
  if (!user) return res.status(404).json({ error: '用户不存在' });

  const match = bcrypt.compareSync(oldPassword, user.password_hash);
  if (!match) return res.status(400).json({ error: '原密码错误' });

  const hash = bcrypt.hashSync(newPassword, 10);
  stmts.updateUserPassword.run({
    id: req.user.userId,
    password_hash: hash,
    updated_at: new Date().toISOString()
  });

  res.json({ message: '密码已更新' });
});

// POST /api/user/avatar（头像上传）
app.post('/api/user/avatar', authMiddleware, upload.single('avatar'), async (req, res) => {
  if (!req.file) {
    return res.status(400).json({ error: '请选择头像图片' });
  }
  const localPath = `/${req.file.destination}/${req.file.filename}`;
  const cdnUrl = await uploadToCloudinary(req.file.path);
  const avatarUrl = cdnUrl || localPath;

  stmts.updateUserProfile.run({
    id: req.user.userId,
    nickname: stmts.getUserById.get(req.user.userId).nickname,
    avatar: avatarUrl,
    updated_at: new Date().toISOString()
  });

  const updated = stmts.getUserById.get(req.user.userId);
  logger.info(`用户 ${req.user.userId} 更新头像: ${avatarUrl}`);
  res.json(updated);
});

// POST /api/reset-password（通过验证码重置密码）
app.post('/api/reset-password', writeLimiter, [
  body('email').isEmail().normalizeEmail().withMessage('请输入有效的邮箱地址'),
  body('code').trim().isLength({ min: 6, max: 6 }).withMessage('验证码为 6 位数字'),
  body('password').isLength({ min: 6, max: 100 }).withMessage('密码长度 6-100 位')
], (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ error: errors.array()[0].msg });
  }

  const { email, code, password } = req.body;
  const emailLower = email.toLowerCase();

  const record = stmts.getLatestVerifyCode.get(emailLower, 'reset');
  if (!record) {
    return res.status(400).json({ error: '请先获取验证码' });
  }
  if (record.code !== code) {
    return res.status(400).json({ error: '验证码错误' });
  }
  if (new Date(record.expires_at).getTime() < Date.now()) {
    return res.status(400).json({ error: '验证码已过期，请重新获取' });
  }

  stmts.markVerifyCodeUsed.run(record.id);

  const user = stmts.getUserByEmail.get(emailLower);
  if (!user) {
    return res.status(400).json({ error: '用户不存在' });
  }

  const hash = bcrypt.hashSync(password, 10);
  stmts.updateUserPassword.run({
    id: user.id,
    password_hash: hash,
    updated_at: new Date().toISOString()
  });

  logger.info(`用户 ${emailLower} 通过验证码重置密码成功`);
  res.json({ message: '密码已重置，请使用新密码登录' });
});

// GET /api/admin-profile（获取管理员公开信息，用于首页侧栏）
app.get('/api/admin-profile', (req, res) => {
  const admin = db.prepare('SELECT nickname, avatar FROM users WHERE role = ? LIMIT 1').get('admin');
  if (!admin) return res.json({ nickname: '林晓雨', avatar: '' });
  res.json({ nickname: admin.nickname || '林晓雨', avatar: admin.avatar || '' });
});

// POST /api/upload-bg（需要登录 — 所有用户可改自己的背景）
app.post('/api/upload-bg', authMiddleware, upload.single('file'), async (req, res) => {
  if (!req.file) {
    return res.status(400).json({ error: '无文件上传' });
  }
  const localPath = `/${req.file.destination}/${req.file.filename}`;
  const cdnUrl = await uploadToCloudinary(req.file.path);
  const finalUrl = cdnUrl || localPath;
  logger.info(`背景上传成功: ${finalUrl}`);
  res.json({ url: finalUrl });
});

// POST /api/ai-assist（AI 写作辅助，仅管理员）
app.post('/api/ai-assist', adminMiddleware, express.json(), async (req, res) => {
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

// POST /api/posts（仅管理员）
app.post('/api/posts', adminMiddleware, upload.array('files', 20), [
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
      url: cdnUrl || `/${f.destination}/${f.filename}`,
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

// PUT /api/posts/:id（仅管理员）
app.put('/api/posts/:id', adminMiddleware, upload.array('files', 20), [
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
      url: cdnUrl || `/${f.destination}/${f.filename}`,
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

// DELETE /api/posts/:id（仅管理员 - 软删除）
app.delete('/api/posts/:id', adminMiddleware, (req, res) => {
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

// ── 图片 Gallery API ─────────────────────────────
// GET /api/gallery
app.get('/api/gallery', (req, res) => {
  const { page = 1, limit = 20 } = req.query;
  const pageNum = Math.max(1, Number(page));
  const limitNum = Math.max(1, Math.min(100, Number(limit)));
  const offset = (pageNum - 1) * limitNum;
  const total = stmts.countGallery.get().total;
  const items = stmts.getGalleryPaged.all(limitNum, offset).map((item) => ({
    ...item,
    url: toClientMediaUrl(item.url)
  }));
  res.json({ items, total, page: pageNum, pages: Math.ceil(total / limitNum) });
});

// POST /api/gallery（仅管理员）
app.post('/api/gallery', adminMiddleware, upload.array('files', 20), async (req, res) => {
  if (!req.files || !req.files.length) {
    return res.status(400).json({ error: '请上传至少一张图片' });
  }
  const now = new Date().toISOString();
  const results = [];
  for (const f of req.files) {
    if (!isImageFile(f)) continue;
    const url = `/${f.destination}/${f.filename}`;
    const safeName = fixOriginalName(f);
    const info = stmts.insertGallery.run({
      url, name: safeName, description: req.body.description || '',
      uploaded_by: req.user.userId, created_at: now
    });
    results.push({ id: Number(info.lastInsertRowid), url, name: safeName });
  }
  if (!results.length) {
    return res.status(400).json({ error: '未检测到可用图片，请上传 jpg/png/webp/gif/avif 格式' });
  }
  res.status(201).json({ items: results, count: results.length });
});

// DELETE /api/gallery/:id（仅管理员）
app.delete('/api/gallery/:id', adminMiddleware, (req, res) => {
  const id = Number(req.params.id);
  const item = stmts.getGalleryById.get(id);
  if (!item) return res.status(404).json({ error: '图片不存在' });
  stmts.deleteGallery.run(id);
  res.json({ message: '已删除' });
});

// ── 视频 Videos API ──────────────────────────────
// GET /api/videos
app.get('/api/videos', (req, res) => {
  const { page = 1, limit = 12 } = req.query;
  const pageNum = Math.max(1, Number(page));
  const limitNum = Math.max(1, Math.min(100, Number(limit)));
  const offset = (pageNum - 1) * limitNum;
  const total = stmts.countVideos.get().total;
  const items = stmts.getVideosPaged.all(limitNum, offset).map((item) => ({
    ...item,
    url: toClientMediaUrl(item.url),
    cover: toClientMediaUrl(item.cover)
  }));
  res.json({ items, total, page: pageNum, pages: Math.ceil(total / limitNum) });
});

// POST /api/videos（仅管理员）
app.post('/api/videos', adminMiddleware, upload.fields([
  { name: 'video', maxCount: 1 },
  { name: 'cover', maxCount: 1 }
]), async (req, res) => {
  const videoFile = req.files?.video?.[0];
  if (!videoFile) return res.status(400).json({ error: '请上传视频文件' });
  if (!isVideoFile(videoFile)) {
    return res.status(400).json({ error: '视频格式不支持，请上传 mp4/webm/mov 等常见格式' });
  }
  const now = new Date().toISOString();

  const webVideoPath = await transcodeVideoForWeb(videoFile.path);

  // 封面：优先用户上传，否则自动生成缩略图
  let cover = '';
  const coverFile = req.files?.cover?.[0];
  if (coverFile) {
    if (!isImageFile(coverFile)) {
      return res.status(400).json({ error: '视频封面格式不支持，请上传 jpg/png/webp 图片' });
    }
    cover = `/${coverFile.destination}/${coverFile.filename}`;
  } else {
    const thumbPath = await generateVideoThumbnail(webVideoPath);
    if (thumbPath) {
      // 缩略图生成在 videos/ 目录，移动到 covers/
      const thumbName = path.basename(thumbPath);
      const coverDest = path.join('uploads', 'covers', thumbName);
      fs.renameSync(thumbPath, coverDest);
      cover = `/uploads/covers/${thumbName}`;
    }
  }

  const url = `/uploads/videos/${path.basename(webVideoPath)}`;

  const safeVideoName = req.body.name || fixOriginalName(videoFile);
  const info = stmts.insertVideo.run({
    url, name: safeVideoName,
    description: req.body.description || '', cover,
    uploaded_by: req.user.userId, created_at: now
  });
  res.status(201).json({ id: Number(info.lastInsertRowid), url, cover, name: safeVideoName });
});

// DELETE /api/videos/:id（仅管理员）
app.delete('/api/videos/:id', adminMiddleware, (req, res) => {
  const id = Number(req.params.id);
  const item = stmts.getVideoById.get(id);
  if (!item) return res.status(404).json({ error: '视频不存在' });
  stmts.deleteVideo.run(id);
  res.json({ message: '已删除' });
});

// ── 音乐 Music API ──────────────────────────────
// GET /api/music
app.get('/api/music', (req, res) => {
  const { page = 1, limit = 20 } = req.query;
  const pageNum = Math.max(1, Number(page));
  const limitNum = Math.max(1, Math.min(100, Number(limit)));
  const offset = (pageNum - 1) * limitNum;
  const total = stmts.countMusic.get().total;
  const items = stmts.getMusicPaged.all(limitNum, offset).map((item) => ({
    ...item,
    url: toClientMediaUrl(item.url),
    cover: toClientMediaUrl(item.cover)
  }));
  res.json({ items, total, page: pageNum, pages: Math.ceil(total / limitNum) });
});

// POST /api/music（仅管理员）
app.post('/api/music', adminMiddleware, upload.fields([
  { name: 'audio', maxCount: 1 },
  { name: 'cover', maxCount: 1 }
]), async (req, res) => {
  const audioFile = req.files?.audio?.[0];
  if (!audioFile) return res.status(400).json({ error: '请上传音频文件' });
  if (!isAudioFile(audioFile)) {
    return res.status(400).json({ error: '音频格式不支持，请上传 mp3/wav/flac/m4a/ogg 等常见格式' });
  }
  const now = new Date().toISOString();

  const url = `/${audioFile.destination}/${audioFile.filename}`;

  let cover = '';
  const coverFile = req.files?.cover?.[0];
  if (coverFile) {
    if (!isImageFile(coverFile)) {
      return res.status(400).json({ error: '音乐封面格式不支持，请上传 jpg/png/webp 图片' });
    }
    cover = `/${coverFile.destination}/${coverFile.filename}`;
  }

  const safeMusicName = req.body.name || fixOriginalName(audioFile);
  const info = stmts.insertMusic.run({
    url, name: safeMusicName,
    artist: req.body.artist || '', cover,
    uploaded_by: req.user.userId, created_at: now
  });
  res.status(201).json({ id: Number(info.lastInsertRowid), url, cover, name: safeMusicName });
});

// DELETE /api/music/:id（仅管理员）
app.delete('/api/music/:id', adminMiddleware, (req, res) => {
  const id = Number(req.params.id);
  const item = stmts.getMusicById.get(id);
  if (!item) return res.status(404).json({ error: '音乐不存在' });
  stmts.deleteMusic.run(id);
  res.json({ message: '已删除' });
});

// POST /api/backup（仅管理员）
app.post('/api/backup', adminMiddleware, (req, res) => {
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

// POST /api/restore（仅管理员）
app.post('/api/restore', adminMiddleware, (req, res) => {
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
    const tables = ['posts', 'media', 'users', 'verify_codes', 'subscribers', 'pending_subscribers', 'send_failures', 'app_state'];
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

app.get('/login', (req, res) => res.sendFile(path.join(__dirname, 'public', 'login.html')));
app.get('/register', (req, res) => res.sendFile(path.join(__dirname, 'public', 'register.html')));
app.get('/gallery', (req, res) => res.sendFile(path.join(__dirname, 'public', 'gallery.html')));
app.get('/videos', (req, res) => res.sendFile(path.join(__dirname, 'public', 'videos.html')));
app.get('/music', (req, res) => res.sendFile(path.join(__dirname, 'public', 'music.html')));
app.get('/profile', (req, res) => res.sendFile(path.join(__dirname, 'public', 'profile.html')));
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

// Cloudinary 媒体代理：解决浏览器侧访问受限导致的历史媒体无法加载
async function fetchCloudinaryWithRetry(url, maxAttempts = 3) {
  let lastErr = null;
  let lastStatus = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);

    try {
      const upstream = await fetch(url, {
        signal: controller.signal,
        headers: {
          'Accept': '*/*',
          'User-Agent': 'JingsiDiaryMediaProxy/1.0'
        }
      });

      if (upstream.ok && upstream.body) {
        return upstream;
      }

      lastStatus = upstream.status;
      // 消耗响应体，避免连接占用
      try { await upstream.arrayBuffer(); } catch {}
    } catch (err) {
      lastErr = err;
    } finally {
      clearTimeout(timer);
    }

    if (attempt < maxAttempts) {
      await new Promise((r) => setTimeout(r, 300 * attempt));
    }
  }

  const statusInfo = lastStatus ? `status=${lastStatus}` : '';
  const errInfo = lastErr?.message ? `error=${lastErr.message}` : '';
  throw new Error([statusInfo, errInfo].filter(Boolean).join(' ').trim() || 'unknown');
}

app.get('/api/media-proxy', async (req, res) => {
  const rawUrl = String(req.query.u || '');
  if (!rawUrl) return res.status(400).json({ error: '缺少媒体地址' });

  let target;
  try {
    target = new URL(rawUrl);
  } catch {
    return res.status(400).json({ error: '媒体地址无效' });
  }

  if (target.protocol !== 'https:' || target.hostname !== 'res.cloudinary.com') {
    return res.status(403).json({ error: '仅允许代理 Cloudinary 资源' });
  }

  try {
    const upstream = await fetchCloudinaryWithRetry(target.toString(), 3);

    const contentType = upstream.headers.get('content-type');
    const contentLength = upstream.headers.get('content-length');
    if (contentType) res.setHeader('Content-Type', contentType);
    if (contentLength) res.setHeader('Content-Length', contentLength);
    res.setHeader('Cache-Control', 'public, max-age=86400');

    Readable.fromWeb(upstream.body).pipe(res);
  } catch (err) {
    logger.error(`媒体代理失败: ${target.pathname} ${err.message}`);
    return res.status(502).json({ error: '媒体代理失败' });
  }
});

app.get('*', (req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));

// 统一错误处理（放在路由之后，确保 Multer/业务异常能被捕获并返回 JSON）
app.use((err, req, res, next) => {
  if (err instanceof multer.MulterError) {
    if (err.code === 'LIMIT_FILE_SIZE') {
      return res.status(400).json({ error: '文件大小超过限制（单个文件最大 100MB）' });
    }
    return res.status(400).json({ error: `上传错误: ${err.message}` });
  }
  if (err.message && err.message.includes('不允许的文件类型')) {
    return res.status(400).json({ error: err.message });
  }

  Sentry.captureException(err);
  logger.error(`Error: ${err.message}, Stack: ${err.stack}`);
  return res.status(500).json({ error: '服务器内部错误' });
});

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