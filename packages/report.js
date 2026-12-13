// ============================================================================
// 投递模块
//
// 把命中事实写成一段话，交给家机；不判断该不该锁，也不给建议语气，只报观测。
// 两条通道：系统通知（人看）+ 待投递队列（家机来取，队列本身由 watch 写进 store）。
// 哪条通就走哪条，失败降级不抛。
// 只被 watch.js 调用；不读时间线、不算时长。
//
// 作者：      @Wujee001
// 创建日期：  2026-12-13
// 版本：      1.1.0
//
// 许可证：MIT License, Copyright (c) 2026 Wujee001
// ============================================================================

'use strict';

const store = require('./store');
const logger = require('./logger');

// ---------------------------------------------------------------------------
// 文案
// ---------------------------------------------------------------------------

/**
 * 两位补零。
 * @param {number} value - 数字
 * @returns {string} 两位字符串
 */
function pad2(value) {
  const n = Number(value);
  return n < 10 ? '0' + n : String(n);
}

/**
 * 把时间戳按设备时区格式化成 HH:MM。
 * @param {number} ts - 毫秒时间戳
 * @param {number} offset - 时区偏移（毫秒）
 * @returns {string} HH:MM
 */
function clockOf(ts, offset) {
  const d = new Date(Number(ts) + (Number(offset) || 0));
  return pad2(d.getUTCHours()) + ':' + pad2(d.getUTCMinutes());
}

/**
 * 分钟取整，最少 1（避免「0 分钟」这种废话）。
 * @param {number} ms - 毫秒
 * @returns {number} 分钟
 */
function minOf(ms) {
  const m = Math.round((Number(ms) || 0) / 60000);
  return m > 0 ? m : 1;
}

/**
 * 生成给家机的那段话。
 *
 * 形态：「[观测] 抖音 30 分钟内 22 分钟（门槛 15），今日 71 分钟，现在 21:07。锁不锁你定。」
 * 只带事实与时间，不带情绪、不给建议——判断权在家机。
 *
 * @param {object} hit - rules.verdict 的一条命中
 * @param {object} [snapshot] - 用量快照，可取 offset 做时区
 * @returns {string} 文案
 */
function buildMessage(hit, snapshot) {
  const h = hit || {};
  const offset = Number(snapshot && snapshot.offset) || 0;
  const label = String(h.label || h.pkg || '未知应用');
  const used = minOf(h.usedMs);
  const limit = minOf(h.limitMs);
  const today = minOf(h.todayMs);
  const clock = clockOf(h.now || Date.now(), offset);
  if (h.kind === 'R2') {
    return '[观测] ' + label + ' 今日已 ' + today + ' 分钟（日上限 ' + limit + '），现在 ' + clock + '。锁不锁你定。';
  }
  const windowMin = Math.round((Number(h.windowMs) || 0) / 60000);
  return '[观测] ' + label + ' ' + windowMin + ' 分钟内 ' + used + ' 分钟（门槛 ' + limit + '），今日 ' + today + ' 分钟，现在 ' + clock + '。锁不锁你定。';
}

// ---------------------------------------------------------------------------
// 投递
// ---------------------------------------------------------------------------

/**
 * 投递一条提示（系统通知通道）。
 *
 * 队列由 watch 在 tick 里写进 store，本函数只负责「让人看见」这一下。
 * 插件内调不到 chat_with_agent 是既定风险，若哪天确认能调，再在这里加直投分支。
 *
 * @param {string} text - 文案
 * @param {object} [meta] - { pkg, kind }
 * @returns {Promise<object>} { ok, channel, error }
 */
async function deliver(text, meta) {
  const body = String(text || '');
  const title = '瞭望塔';
  if (typeof Tools === 'undefined' || !Tools || !Tools.System || typeof Tools.System.sendNotification !== 'function') {
    logger.warn('投递降级：宿主没有 sendNotification');
    return { ok: false, channel: 'none', error: 'sendNotification 不可用' };
  }
  try {
    await Tools.System.sendNotification(body, title);
    return { ok: true, channel: 'notification', error: '' };
  } catch (error) {
    const msg = error && error.message ? String(error.message) : String(error);
    logger.warn('投递失败（只影响通知，队列已落盘）：' + msg);
    return { ok: false, channel: 'none', error: msg };
  }
}

/**
 * 家机来取：返回队列里未取走的记录并标记已取。
 * @param {number} [limit] - 最多取几条，默认 10
 * @param {number} [offset] - 设备时区偏移（毫秒），由调用方从 usage.currentOffset 取
 * @returns {Promise<object[]>} 记录数组
 */
async function takePending(limit, offset) {
  const max = Number(limit) > 0 ? Math.floor(Number(limit)) : 10;
  const now = Date.now();
  const key = store.dayKey(now, isFinite(Number(offset)) ? Number(offset) : 0);
  let snapshot = {};
  try {
    snapshot = await store.readSnapshot(key);
  } catch (error) {
    return [];
  }
  const queue = Array.isArray(snapshot.pending) ? snapshot.pending : [];
  if (!queue.length) {
    return [];
  }
  const taken = queue.slice(0, max);
  snapshot.pending = queue.slice(max);
  try {
    await store.writeSnapshot(key, snapshot);
  } catch (error) {
    logger.warn('取队列后回写失败，下轮可能重复：' + (error && error.message ? error.message : error));
  }
  return taken;
}

// ---------------------------------------------------------------------------
// 导出
// ---------------------------------------------------------------------------

exports.buildMessage = buildMessage;
exports.deliver = deliver;
exports.takePending = takePending;
