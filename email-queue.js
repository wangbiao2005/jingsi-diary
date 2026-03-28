/**
 * 异步邮件队列 — 基于 SQLite 的内存工作器
 *
 * 特性：
 * - 非阻塞：API 立即返回，后台逐批处理
 * - 重试：最多 3 次，指数退避（2s → 4s → 8s）
 * - 进度追踪：通过 batch_id 查询发送状态
 * - 频率限制：同一类型每天最多 1 次群发
 */
const crypto = require('crypto');

let transporter = null;
let logger = console;
let stmts = null;
let db = null;
let emailUser = '';
let processing = false;

const BATCH_SIZE = 5;       // 每批处理数
const BATCH_INTERVAL = 2000; // 批次间隔 ms
const BASE_RETRY_DELAY = 2000; // 基础重试延迟 ms

function init(options) {
  transporter = options.transporter;
  logger = options.logger || console;
  stmts = options.stmts;
  db = options.db;
  emailUser = options.emailUser || '';
}

/**
 * 创建一批邮件任务
 * @returns {string} batch_id
 */
function createBatch(jobs, jobType) {
  const batchId = crypto.randomBytes(12).toString('hex');
  const now = new Date().toISOString();

  const insertTx = db.transaction(() => {
    stmts.insertBatch.run({
      id: batchId,
      job_type: jobType,
      total: jobs.length,
      created_at: now,
    });

    for (const job of jobs) {
      stmts.insertEmailJob.run({
        job_type: jobType,
        subject: job.subject,
        recipient_email: job.to,
        html_body: job.html,
        max_attempts: 3,
        batch_id: batchId,
        created_at: now,
      });
    }
  });

  insertTx();
  logger.info(`邮件批次创建: ${batchId}, 类型: ${jobType}, 共 ${jobs.length} 封`);

  // 触发异步处理
  setImmediate(() => processQueue());

  return batchId;
}

/**
 * 检查今天是否已经群发过（频率限制）
 */
function canSendBulkToday(jobType) {
  const last = stmts.getLastBatchByType.get(jobType);
  if (!last) return true;

  const lastDate = new Date(last.created_at).toDateString();
  const today = new Date().toDateString();
  return lastDate !== today;
}

/**
 * 获取批次状态
 */
function getBatchStatus(batchId) {
  const batch = stmts.getBatch.get(batchId);
  if (!batch) return null;

  const stats = stmts.getBatchStats.all(batchId);
  const statusMap = {};
  for (const s of stats) {
    statusMap[s.status] = s.count;
  }

  return {
    id: batch.id,
    type: batch.job_type,
    total: batch.total,
    sent: batch.sent,
    failed: batch.failed,
    status: batch.status,
    pending: statusMap['pending'] || 0,
    succeeded: statusMap['sent'] || 0,
    failedCount: statusMap['failed'] || 0,
    retrying: statusMap['retrying'] || 0,
    created_at: batch.created_at,
    completed_at: batch.completed_at,
    progress: batch.total > 0 ? Math.round(((batch.sent + batch.failed) / batch.total) * 100) : 0,
  };
}

/**
 * 获取最近的批次列表
 */
function getRecentBatches(limit = 10) {
  const batches = stmts.getRecentBatches.all(limit);
  return batches.map(b => ({
    id: b.id,
    type: b.job_type,
    total: b.total,
    sent: b.sent,
    failed: b.failed,
    status: b.status,
    progress: b.total > 0 ? Math.round(((b.sent + b.failed) / b.total) * 100) : 0,
    created_at: b.created_at,
    completed_at: b.completed_at,
  }));
}

/**
 * 核心：处理邮件队列
 */
async function processQueue() {
  if (processing) return;
  processing = true;

  try {
    while (true) {
      const jobs = stmts.getPendingJobs.all(BATCH_SIZE);
      if (jobs.length === 0) break;

      for (const job of jobs) {
        await processJob(job);
      }

      // 批次间休眠
      await sleep(BATCH_INTERVAL);
    }
  } catch (err) {
    logger.error(`邮件队列处理异常: ${err.message}`);
  } finally {
    processing = false;

    // 检查是否还有待处理任务
    const remaining = stmts.getPendingJobs.all(1);
    if (remaining.length > 0) {
      setTimeout(() => processQueue(), BATCH_INTERVAL);
    }
  }
}

/**
 * 处理单个邮件任务（含重试逻辑）
 */
async function processJob(job) {
  const now = new Date().toISOString();
  const attempt = job.attempts + 1;

  try {
    await transporter.sendMail({
      from: `"静思日记" <${emailUser}>`,
      to: job.recipient_email,
      subject: job.subject,
      html: job.html_body,
    });

    // 成功
    stmts.updateJobStatus.run({
      id: job.id,
      status: 'sent',
      attempts: attempt,
      last_error: null,
      updated_at: now,
    });

    // 更新批次计数
    updateBatchProgress(job.batch_id);
    logger.info(`邮件发送成功: ${job.recipient_email} (尝试 ${attempt}/${job.max_attempts})`);
  } catch (err) {
    const isRetryable = attempt < job.max_attempts;
    stmts.updateJobStatus.run({
      id: job.id,
      status: isRetryable ? 'pending' : 'failed',
      attempts: attempt,
      last_error: err.message,
      updated_at: now,
    });

    if (isRetryable) {
      // 指数退避：2s → 4s → 8s
      const delay = BASE_RETRY_DELAY * Math.pow(2, attempt - 1);
      logger.warn(`邮件发送失败，将在 ${delay}ms 后重试 (${attempt}/${job.max_attempts}): ${job.recipient_email} - ${err.message}`);
      await sleep(delay);
    } else {
      logger.error(`邮件发送最终失败 (${attempt}/${job.max_attempts}): ${job.recipient_email} - ${err.message}`);
      stmts.insertFailure.run({ email: job.recipient_email, error: err.message, created_at: now });
      updateBatchProgress(job.batch_id);
    }
  }
}

/**
 * 更新批次进度
 */
function updateBatchProgress(batchId) {
  if (!batchId) return;

  const stats = stmts.getBatchStats.all(batchId);
  const statusMap = {};
  for (const s of stats) {
    statusMap[s.status] = s.count;
  }

  const sent = statusMap['sent'] || 0;
  const failed = statusMap['failed'] || 0;
  const pending = statusMap['pending'] || 0;

  const batch = stmts.getBatch.get(batchId);
  if (!batch) return;

  const isComplete = pending === 0;
  stmts.updateBatch.run({
    id: batchId,
    sent,
    failed,
    status: isComplete ? (failed === 0 ? 'completed' : 'partial') : 'processing',
    completed_at: isComplete ? new Date().toISOString() : null,
  });
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

module.exports = { init, createBatch, canSendBulkToday, getBatchStatus, getRecentBatches };
