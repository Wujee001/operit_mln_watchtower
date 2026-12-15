// ============================================================================
// 规则模块
//
// 纯逻辑：分类、单条判定线、频控。不碰文件、不发通知、不打日志，输入输出全是普通对象。
// 由 watch.js 调用；usage.js 也用它的黑名单拼 grep -v。改口径只改这里的常量，别散到别处。
//
// 作者：      @Wujee001
// 创建日期：  2026-12-13（最近更新 2026-12-15）
// 版本：      1.2.5
//
// 许可证：MIT License, Copyright (c) 2026 Wujee001
// ============================================================================

'use strict';

// ---------------------------------------------------------------------------
// 口径常量
//
// 单位统一毫秒。2026-12-15 收成一条：不再给 DeepSeek / 抖音单开日上限，
// 也不再给微信 / 豆包放宽到 45/30，所有应用一律「30 分钟窗内 ≥15 分钟」。
// 改动须走商谈。
// ---------------------------------------------------------------------------

/** 判定窗口：30 分钟。 */
const WATCH_WINDOW_MS = 30 * 60 * 1000;
/** 阈值：窗口内前台累计 15 分钟。 */
const WATCH_LIMIT_MS = 15 * 60 * 1000;

/** 频控：同一应用两次提示最小间隔 15 分钟。 */
const REPEAT_GAP_MS = 15 * 60 * 1000;
// 频控：每日条数上限已于 2026-12-13 取消（Wujee001 定：不限量）。只留冷却间隔，防同一轮连发。

/** 「仍在用」闸：最近 15 分钟内该应用前台 ≥3 分钟才允许报。
 *  窗口判定本身会随时间滑动，但仍要这道闸兜底：人停手后窗内残留的分钟数不会立刻归零，
 *  不卡一下会多叫一次。门槛取 3 分钟（2026-12-14 定）：窗长 15 分钟固定，
 *  停手约 12 分钟后窗内剩不到 3 分钟，自动静默；重新用够 3 分钟才会再叫。
 */
const ACTIVE_WINDOW_MS = 15 * 60 * 1000;
const ACTIVE_MIN_MS = 3 * 60 * 1000;

/** 硬排除：系统壳与自身，一律不统计。
 *  2026-12-13 真机核对（pm list packages + 当日 ACTIVITY_RESUMED 计数）：桌面 522 次、
 *  短信 74、手机管家 64、设置 62、电话 14、Shizuku 7 —— 全是系统自己在切，不该计入「你在用」。
 *  SystemUI / 输入法不产生 ACTIVITY_RESUMED，仍一并排除，防版本差异。
 */
const EXCLUDED_APPS = [
  'com.ai.assistance.operit',
  'com.huawei.android.launcher',
  'com.huawei.desktop.systemui',
  'com.android.systemui',
  'com.android.settings',
  'com.android.providers.settings',
  'com.android.mms',
  'com.huawei.ohos.mms',
  'com.android.mms.service',
  'com.android.phone',
  'com.huawei.ohos.inputmethod',
  'com.huawei.systemmanager',
  'moe.shizuku.privileged.api'
];

/** 显示名对照表：只为了消息好读，缺的包直接显示包名。 */
const LABELS = {
  'com.tencent.mm': '微信',
  'com.larus.nova': '豆包',
  'com.deepseek.chat': 'DeepSeek',
  'com.ss.android.ugc.aweme': '抖音',
  'com.xingin.xhs': '小红书',
  'com.jingdong.app.mall': '京东',
  'com.easy.abroad': 'Easy Abroad',
  'com.ai.assistance.operit': 'Operit'
};

// ---------------------------------------------------------------------------
// 分类
// ---------------------------------------------------------------------------

/**
 * 取包名的显示名，没有对照就返回包名本身。
 * @param {string} pkg - 包名
 * @returns {string} 显示名
 */
function labelOf(pkg) {
  const name = String(pkg || '');
  return LABELS[name] || name;
}

/**
 * 判一个包是要看的还是排掉的。现在没有名单分层，只有「排除 / 观测」两种。
 * @param {string} pkg - 包名
 * @returns {string} 'excluded' | 'watch'
 */
function classify(pkg) {
  const name = String(pkg || '');
  if (!name) {
    return 'excluded';
  }
  if (EXCLUDED_APPS.indexOf(name) >= 0) {
    return 'excluded';
  }
  return 'watch';
}

// ---------------------------------------------------------------------------
// 判定
// ---------------------------------------------------------------------------

/**
 * 跑一遍判定，返回本轮命中的列表。
 *
 * 入参 snapshot 由 watch 组装，至少含：
 *   apps: { [pkg]: { label, window30, window15, todayMs } }
 * 返回每条 { pkg, label, kind: 'W30', windowMs, limitMs, usedMs, todayMs, recentMs, now }。
 *
 * 先过「仍在用」闸：最近 15 分钟前台不足 3 分钟直接不报。
 *
 * @param {object} snapshot - 用量快照
 * @param {number} now - 当前时间戳
 * @returns {object[]} 命中列表，未命中返回空数组
 */
function verdict(snapshot, now) {
  const at = Number(now) > 0 ? Number(now) : Date.now();
  const apps = (snapshot && snapshot.apps) || {};
  const hits = [];
  Object.keys(apps).forEach(function (pkg) {
    const info = apps[pkg] || {};
    if (classify(pkg) === 'excluded') {
      return;
    }
    const w30 = Number(info.window30) || 0;
    const w15 = Number(info.window15) || 0;
    if (w15 < ACTIVE_MIN_MS) {
      return;
    }
    if (w30 < WATCH_LIMIT_MS) {
      return;
    }
    hits.push({
      pkg: pkg,
      label: info.label || labelOf(pkg),
      kind: 'W30',
      windowMs: WATCH_WINDOW_MS,
      usedMs: w30,
      limitMs: WATCH_LIMIT_MS,
      todayMs: Number(info.todayMs) || 0,
      recentMs: w15,
      now: at
    });
  });
  return hits;
}

/**
 * 频控：这条命中现在该不该发。
 *
 * 只看冷却：距上次提示满 15 分钟才放行，缺记录视为可发。
 * 每日条数上限已按 2026-12-13 的口径废除，这里不再计数。
 * @param {object} record - 该应用当日计数记录
 * @param {number} now - 当前时间戳
 * @returns {boolean} 该发 true
 */
function shouldRate(record, now) {
  const at = Number(now) > 0 ? Number(now) : Date.now();
  if (!record) {
    return true;
  }
  const last = Number(record.lastHitTs) || 0;
  if (last <= 0) {
    return true;
  }
  return at - last >= REPEAT_GAP_MS;
}

// ---------------------------------------------------------------------------
// 导出
// ---------------------------------------------------------------------------

exports.EXCLUDED_APPS = EXCLUDED_APPS;
exports.WATCH_WINDOW_MS = WATCH_WINDOW_MS;
exports.WATCH_LIMIT_MS = WATCH_LIMIT_MS;
exports.ACTIVE_WINDOW_MS = ACTIVE_WINDOW_MS;
exports.classify = classify;
exports.labelOf = labelOf;
exports.verdict = verdict;
exports.shouldRate = shouldRate;