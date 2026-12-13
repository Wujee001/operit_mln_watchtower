// ============================================================================
// 落盘模块
//
// 当日观测数据的唯一读写口：前台事件时间线与当日计数 / 待投递队列。
// 文件放插件配置目录（ToolPkg.getConfigDir），按日期分文件，0 点自然滚动，不做跨日合并：
//   state/timeline-2026-12-13.jsonl  前台切换 / 灭屏事件，只追加
//   state/watch-2026-12-13.json      计数、上次提示时间、待投递队列，整文件覆盖
// 只被 usage.js 与 watch.js 调用；写失败一律抛给上层，由 watch 决定降级（不吞）。
//
// 作者：      @Wujee001
// 创建日期：  2026-12-13
// 版本：      1.1.0
//
// 许可证：MIT License, Copyright (c) 2026 Wujee001
// ============================================================================

'use strict';

// ---------------------------------------------------------------------------
// 常量
// ---------------------------------------------------------------------------

/** 时间线文件名前缀。 */
const PREFIX_TIMELINE = 'timeline-';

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
 * （usage.currentOffset 里已经走 date +%z 取过一次）。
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
 * 保证目录存在并返回完整路径；配置目录不可用返回空串。
 * @param {string} name - 文件名
 * @returns {string} 绝对路径
 */
function filePath(name) {
  const base = baseDir();
  return base ? base + '/state/' + name : '';
}

/**
 * 时间线文件路径。
 * @param {string} key - 当日键
 * @returns {string} 绝对路径
 */
function timelinePath(key) {
  return filePath(PREFIX_TIMELINE + String(key || '') + '.jsonl');
}

/**
 * 快照文件路径。
 * @param {string} key - 当日键
 * @returns {string} 绝对路径
 */
function snapshotPath(key) {
  return filePath(PREFIX_SNAPSHOT + String(key || '') + '.json');
}

// ---------------------------------------------------------------------------
// 时间线
// ---------------------------------------------------------------------------

/**
 * 追加一条时间线记录（前台切换 / 灭屏 / 亮屏）。
 *
 * 记录形态 { kind, pkg, ts }；kind 取 enter / leave / screen_off / screen_on。
 * 只追加不重写，单日文件坏了也只坏当天，不影响历史。
 *
 * @param {object} record - 一条事件
 * @returns {Promise<void>}
 */
async function appendTimeline(record) {
  const item = record || {};
  const ts = Number(item.ts) > 0 ? Number(item.ts) : Date.now();
  const key = item.day ? String(item.day) : dayKey(ts, item.offset);
  const path = timelinePath(key);
  if (!path) {
    throw new Error('配置目录不可用，时间线无法落盘');
  }
  const line = JSON.stringify({ kind: String(item.kind || ''), pkg: String(item.pkg || ''), ts: ts }) + '\n';
  await Tools.Files.write(path, line, true);
}

/**
 * 读当日时间线，按时间升序返回；文件不存在返回空数组。
 * @param {string} key - 当日键
 * @returns {Promise<object[]>} 事件数组
 */
async function readTimeline(key) {
  const path = timelinePath(key);
  if (!path) {
    return [];
  }
  let text = '';
  try {
    text = String(await Tools.Files.read(path) || '');
  } catch (error) {
    return [];
  }
  const out = [];
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i].trim();
    if (!line) {
      continue;
    }
    try {
      const item = JSON.parse(line);
      if (item && Number(item.ts) > 0) {
        out.push({ kind: String(item.kind || ''), pkg: String(item.pkg || ''), ts: Number(item.ts) });
      }
    } catch (error) {
      // 坏行跳过，不让一行毁掉整天
    }
  }
  out.sort(function (a, b) { return a.ts - b.ts; });
  return out;
}

// ---------------------------------------------------------------------------
// 当日快照
// ---------------------------------------------------------------------------

/**
 * 读当日快照：各应用的上次提示时间、提示次数、待投递队列。
 *
 * 形态：{ day, updatedAt, apps: { [pkg]: { lastHitTs, hitCount } }, pending: [ { pkg, kind, at } ] }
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
    const text = String(await Tools.Files.read(path) || '');
    const data = JSON.parse(text);
    return data && typeof data === 'object' ? data : {};
  } catch (error) {
    return {};
  }
}

/**
 * 写当日快照（整文件覆盖，先写临时文件再替换，避免写一半断电留坏文件）。
 * @param {string} key - 当日键
 * @param {object} data - 快照对象
 * @returns {Promise<void>}
 */
async function writeSnapshot(key, data) {
  const path = snapshotPath(key);
  if (!path) {
    throw new Error('配置目录不可用，快照无法落盘');
  }
  const tmp = path + '.tmp';
  const text = JSON.stringify(data || {});
  await Tools.Files.write(tmp, text, false);
  try {
    await Tools.Files.deleteFile(path, false);
  } catch (error) {
    // 目标不存在时 deleteFile 可能报错，忽略
  }
  await Tools.Files.move(tmp, path);
}

/**
 * 清掉超过 KEEP_DAYS 天的快照与时间线。失败只返回 0，不抛。
 * @param {string} key - 今天的当日键，形如 2026-12-13
 * @returns {Promise<number>} 删掉的条目数
 */
async function pruneOld(key) {
  if (KEEP_DAYS <= 0) {
    return 0;
  }
  const dir = baseDir() ? baseDir() + '/state' : '';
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
    const hit = name.match(/^(?:timeline|watch)-(\d{4}-\d{2}-\d{2})/);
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

exports.baseDir = baseDir;
exports.dayKey = dayKey;
exports.appendTimeline = appendTimeline;
exports.readTimeline = readTimeline;
exports.readSnapshot = readSnapshot;
exports.writeSnapshot = writeSnapshot;
exports.pruneOld = pruneOld;
exports.timelinePath = timelinePath;
exports.snapshotPath = snapshotPath;
