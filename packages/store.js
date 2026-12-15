// ============================================================================
// 落盘模块
//
// 当日计数与待投递队列的唯一读写口：state/watch-<日期>.json，按日期分文件，0 点自然滚动。
// 前台事件不再另存一份时间线——dumpsys 事件流本身就是原始记录，抄一遍没人读。
// 只被 watch.js 与 report.js 调用；写失败抛给上层，由 watch 决定降级。
//
// 作者：      @Wujee001
// 创建日期：  2026-12-13（最近更新 2026-12-14）
// 版本：      1.2.5
//
// 许可证：MIT License, Copyright (c) 2026 Wujee001
// ============================================================================

'use strict';

const logger = require('./logger');

// ---------------------------------------------------------------------------
// 常量
// ---------------------------------------------------------------------------

/** 当日快照文件名前缀。 */
const PREFIX_SNAPSHOT = 'watch-';

/** 快照保留天数（滚动删除更早的 watch-* 文件）。0 表示不清理。 */
const KEEP_DAYS = 7;

// ---------------------------------------------------------------------------
// 路径与日期
// ---------------------------------------------------------------------------

/**
 * 取插件配置目录，取不到返回空串（由调用方判定不可用）。
 * @returns {string} 绝对路径
 */
function baseDir() {
  let dir = '';
  try {
    dir = ToolPkg.getConfigDir('mln_watchtower') || '';
  } catch (error) {
    dir = '';
    logger.debug('取配置目录失败：' + (error && error.message ? error.message : error));
  }
  return dir;
}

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
 * 由时间戳算出当日键，形如 2026-12-13。
 * 用「时间戳 + 偏移」后读 UTC 字段，绕开 QuickJS 本地时区不可靠的问题；偏移由调用方给
 * （logger.offsetAsync 已经取过一次并缓存）。
 * @param {number} [timestamp] - 毫秒时间戳，默认当前
 * @param {number} [offset] - 设备时区偏移（毫秒），省略按 0
 * @returns {string} 当日键
 */
function dayKey(timestamp, offset) {
  const at = Number(timestamp) > 0 ? Number(timestamp) : Date.now();
  const off = isFinite(Number(offset)) ? Number(offset) : 0;
  const d = new Date(at + off);
  return d.getUTCFullYear() + '-' + pad2(d.getUTCMonth() + 1) + '-' + pad2(d.getUTCDate());
}

/**
 * 快照文件绝对路径；配置目录不可用返回空串。
 * @param {string} key - 当日键
 * @returns {string} 绝对路径
 */
function snapshotPath(key) {
  const base = baseDir();
  return base ? base + '/state/' + PREFIX_SNAPSHOT + String(key || '') + '.json' : '';
}

// ---------------------------------------------------------------------------
// 当日快照
// ---------------------------------------------------------------------------

/**
 * 读当日快照：各应用的上次提示时间、提示次数、待投递队列。
 *
 * 形态：{ day, offset, updatedAt, apps: { [pkg]: { lastHitTs, hitCount, lastKind } },
 *        pending: [ { pkg, label, kind, windowMs, usedMs, limitMs, todayMs, at } ], hits: [ … ] }
 *
 * @param {string} key - 当日键
 * @returns {Promise<object>} 快照对象，文件缺失或坏掉返回 {}
 */
async function readSnapshot(key) {
  const path = snapshotPath(key);
  if (!path) {
    return {};
  }
  try {
    // 宿主 Tools.Files.read 返回对象（带 content），不是裸字符串；直接 String() 会得到 [object Object]
    const raw = await Tools.Files.read(path);
    const text = typeof raw === 'string'
      ? raw
      : String((raw && (raw.content || raw.output)) || '');
    if (!text) {
      return {};
    }
    const data = JSON.parse(text);
    return data && typeof data === 'object' ? data : {};
  } catch (error) {
    // 当天首轮还没文件是常态，用 debug 留痕，不污染 INFO 日志
    logger.debug('读快照失败（当天首轮属正常）：' + (error && error.message ? error.message : error));
    return {};
  }
}

/**
 * 写当日快照（整文件覆盖）。
 *
 * 先写 .tmp，再尝试用 move 顶掉正式文件；move 失败（部分宿主不允许覆盖）就直接写正式文件。
 * 两条路都失败才抛，交给 watch 记 WARN。快照只有几 KB，直接覆盖的窗口损失可以接受。
 *
 * @param {string} key - 当日键
 * @param {object} data - 快照对象
 * @returns {Promise<void>}
 */
async function writeSnapshot(key, data) {
  const path = snapshotPath(key);
  if (!path) {
    throw new Error('配置目录不可用，快照无法落盘');
  }
  const text = JSON.stringify(data || {});
  const tmp = path + '.tmp';
  await Tools.Files.write(tmp, text, false);
  try {
    await Tools.Files.move(tmp, path);
    return;
  } catch (error) {
    // 某些宿主 move 不覆盖已存在文件，退回直接写
  }
  try {
    await Tools.Files.write(path, text, false);
  } catch (error) {
    throw new Error('快照写入失败：' + (error && error.message ? error.message : error));
  }
  try {
    await Tools.Files.deleteFile(tmp, false);
  } catch (error) {
    // 残渣删不掉不影响正确性
  }
}

/**
 * 清掉超过 KEEP_DAYS 天的快照。失败只返回 0，不抛。
 * @param {string} key - 今天的当日键，形如 2026-12-13
 * @returns {Promise<number>} 删掉的条目数
 */
async function pruneOld(key) {
  if (KEEP_DAYS <= 0) {
    return 0;
  }
  const base = baseDir();
  const dir = base ? base + '/state' : '';
  if (!dir || typeof Tools.Files.list !== 'function') {
    return 0;
  }
  let names = [];
  try {
    const raw = await Tools.Files.list(dir);
    names = Array.isArray(raw) ? raw : [];
  } catch (error) {
    return 0;
  }
  const today = String(key || '');
  const cut = new Date(today + 'T00:00:00Z').getTime() - KEEP_DAYS * 24 * 60 * 60 * 1000;
  let removed = 0;
  for (let i = 0; i < names.length; i += 1) {
    const name = typeof names[i] === 'string' ? names[i] : String((names[i] && names[i].name) || '');
    const hit = name.match(/^watch-(\d{4}-\d{2}-\d{2})\.json$/);
    if (!hit) {
      continue;
    }
    const at = new Date(hit[1] + 'T00:00:00Z').getTime();
    if (!isFinite(at) || at >= cut) {
      continue;
    }
    try {
      await Tools.Files.deleteFile(dir + '/' + name, false);
      removed += 1;
    } catch (error) {
      // 单个删不掉不影响其他
    }
  }
  return removed;
}

// ---------------------------------------------------------------------------
// 导出
// ---------------------------------------------------------------------------

exports.dayKey = dayKey;
exports.readSnapshot = readSnapshot;
exports.writeSnapshot = writeSnapshot;
exports.pruneOld = pruneOld;
