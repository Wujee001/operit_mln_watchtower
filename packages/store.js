// ============================================================================
// 落盘模块
//
// 当日观测数据的唯一读写口：前台事件时间线与当日计数/基线/名单快照。
// 文件放插件配置目录（ToolPkg.getConfigDir），按日期分文件，0 点自然滚动，不做跨日合并。
// 只被 usage.js 与 watch.js 调用；写失败一律抛给上层，由 watch 决定降级（不吞）。
//
// 作者：      @Wujee001
// 创建日期：  2026-12-13
// 版本：      1.0.0
//
// 许可证：MIT License, Copyright (c) 2026 Wujee001
// ============================================================================

'use strict';

// ---------------------------------------------------------------------------
// 常量
//
// TODO: 文件名与保留天数待确认（草案写 timeline-<日期>.jsonl + watch.json）。
// ---------------------------------------------------------------------------

/** 当日时间线文件名前缀。 */
const PREFIX_TIMELINE = 'timeline-';

/** 当日快照文件名（计数 / 基线 / 名单）。 */
const FILE_SNAPSHOT = 'watch.json';

// ---------------------------------------------------------------------------
// 路径与日期
// ---------------------------------------------------------------------------

/**
 * 取插件配置目录，取不到返回空串（由调用方判定不可用）。
 * @returns {string} 绝对路径
 */
function baseDir() {
  throw new Error('TODO: 未实现 —— 调 ToolPkg.getConfigDir(\'mln_watchtower\')，失败返回空串');
}

/**
 * 由时间戳算出当日键，形如 2026-12-13，按设备时区（走 Java 桥 TimeZone，与 logger 一致）。
 * @param {number} [timestamp] - 毫秒时间戳，默认当前
 * @returns {string} 当日键
 */
function dayKey(timestamp) {
  throw new Error('TODO: 未实现 —— 时区取法与 logger.offsetMs 对齐');
}

// ---------------------------------------------------------------------------
// 时间线
// ---------------------------------------------------------------------------

/**
 * 追加一条时间线记录（前台切换 / 灭屏 / 亮屏）。
 *
 * 记录形态待定：{ kind, pkg, ts }；kind 取 enter / leave / screen_off / screen_on。
 * 只追加不重写，单日文件坏了也只坏当天，不影响历史。
 *
 * @param {object} record - 一条事件
 * @returns {Promise<void>}
 */
async function appendTimeline(record) {
  throw new Error('TODO: 未实现 —— Tools.Files.write(path, line, true) 追加，父目录自动创建');
}

/**
 * 读当日时间线，按时间升序返回；文件不存在返回空数组。
 * @param {string} key - 当日键
 * @returns {Promise<object[]>} 事件数组
 */
async function readTimeline(key) {
  throw new Error('TODO: 未实现 —— 逐行 JSON.parse，坏行跳过并计数');
}

// ---------------------------------------------------------------------------
// 当日快照
// ---------------------------------------------------------------------------

/**
 * 读当日快照：各应用的上次读数、基线、提示计数与上次提示时间。
 * @param {string} key - 当日键
 * @returns {Promise<object>} 快照对象，缺失字段由调用方补默认值
 */
async function readSnapshot(key) {
  throw new Error('TODO: 未实现 —— 文件缺失返回 {}，不抛');
}

/**
 * 写当日快照（整文件覆盖，先写临时文件再 mv，避免写一半断电留坏文件）。
 * @param {string} key - 当日键
 * @param {object} data - 快照对象
 * @returns {Promise<void>}
 */
async function writeSnapshot(key, data) {
  throw new Error('TODO: 未实现 —— 临时文件 + Tools.Files.move 原子替换');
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
