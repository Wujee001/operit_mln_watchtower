// ============================================================================
// 规则模块
//
// 纯逻辑：分类、三条判定线、频控。不碰文件、不发通知、不打日志，输入输出全是普通对象。
// 由 watch.js 调用；改规则只改这里的常量，别把口径散到别处。
//
// 作者：      @Wujee001
// 创建日期：  2026-12-13
// 版本：      1.0.0
//
// 许可证：MIT License, Copyright (c) 2026 Wujee001
// ============================================================================

'use strict';

// ---------------------------------------------------------------------------
// 口径常量
//
// 单位统一毫秒。R1/R2/R3 的数值由 Wujee001 在 2026-12-13 定下，改动须走商谈。
// R6（抑制窗）已于 2026-12-13 取消：注入侧关掉了「应用使用时长 / 当前屏幕应用」，
// 不再有重复推送，规则回到 R1–R5 五条，本模块不留抑制窗逻辑。
// ---------------------------------------------------------------------------

/** R1 窗口：45 分钟。 */
const LOOSE_WINDOW_MS = 45 * 60 * 1000;
/** R1 阈值：窗口内 30 分钟。 */
const LOOSE_LIMIT_MS = 30 * 60 * 1000;

/** R2 日上限：1.5 小时。 */
const DAILY_CAP_MS = 90 * 60 * 1000;

/** R3 窗口：30 分钟。 */
const OTHER_WINDOW_MS = 30 * 60 * 1000;
/** R3 阈值：窗口内 15 分钟。 */
const OTHER_LIMIT_MS = 15 * 60 * 1000;

/** 频控：同一应用两次提示最小间隔 15 分钟。 */
const REPEAT_GAP_MS = 15 * 60 * 1000;
/** 频控：同一应用每日提示上限 6 条。 */
const MAX_HITS_PER_DAY = 6;

/** 只窗口管、不进日总量：微信、豆包。 */
const LOOSE_APPS = ['com.tencent.mm', 'com.larus.nova'];

/** 走日上限：DeepSeek、抖音。 */
const DAILY_CAP_APPS = ['com.deepseek.chat', 'com.ss.android.ugc.aweme'];

/** 硬排除：系统壳与自身，一律不统计。
 *  TODO: 包名待用 list_installed_apps 在真机上核对后填实（桌面/系统UI/设置/Operit/Shizuku/输入法/电话/短信）。
 */
const EXCLUDED_APPS = [];

// ---------------------------------------------------------------------------
// 分类
// ---------------------------------------------------------------------------

/**
 * 判一个包属于哪条线。
 * @param {string} pkg - 包名
 * @returns {string} 'excluded' | 'loose'（R1）| 'daily'（R2）| 'other'（R3）
 */
function classify(pkg) {
  throw new Error('TODO: 未实现 —— 三张名单查表，顺序：excluded → loose → daily → other');
}

// ---------------------------------------------------------------------------
// 判定
// ---------------------------------------------------------------------------

/**
 * 跑一遍三条线，返回本轮命中的列表。
 *
 * 入参 snapshot 由 watch 组装，至少含：
 *   apps: { [pkg]: { label, window45, window30, todayMs } }
 * 返回每条 { pkg, label, kind: 'R1'|'R2'|'R3', windowMs, limitMs, todayMs, now }。
 *
 * @param {object} snapshot - 用量快照
 * @param {number} now - 当前时间戳
 * @returns {object[]} 命中列表，未命中返回空数组
 */
function verdict(snapshot, now) {
  throw new Error('TODO: 未实现 —— R1/R2/R3 各自比较，边界取「≥」');
}

/**
 * 频控：这条命中现在该不该发。
 *
 * 需 record 里有 lastHitTs 与 hitCount（当日累计）。规则：距上次 ≥15 分钟且当日 <6 条。
 * @param {object} record - 该应用当日计数记录
 * @param {number} now - 当前时间戳
 * @returns {boolean} 该发 true
 */
function shouldRate(record, now) {
  throw new Error('TODO: 未实现 —— 缺记录视为可发');
}

// ---------------------------------------------------------------------------
// 导出
// ---------------------------------------------------------------------------

exports.LOOSE_APPS = LOOSE_APPS;
exports.DAILY_CAP_APPS = DAILY_CAP_APPS;
exports.EXCLUDED_APPS = EXCLUDED_APPS;
exports.classify = classify;
exports.verdict = verdict;
exports.shouldRate = shouldRate;
