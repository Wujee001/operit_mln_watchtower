// ============================================================================
// 用量计算模块
//
// 两个取数口：日累计走 dumpsys usagestats 的 In-memory daily 段（与「健康使用手机」同源），
// 滚动窗口走同一份输出里的 ACTIVITY_RESUMED / SCREEN_* 事件流（秒级时间戳）。
// 全量 dumpsys 是 13k 行 / 3MB，必须在设备侧用 awk/grep/tail 掐到几十 KB 再回传。
// 只被 watch.js 调用；本模块不判定、不落盘。
//
// 作者：      @Wujee001
// 创建日期：  2026-12-13
// 版本：      1.1.0（2026-12-13 落两个取数口 + usage_probe；区间聚合仍为占位）
//
// 许可证：MIT License, Copyright (c) 2026 Wujee001
// ============================================================================

'use strict';

const rules = require('./rules');

// ---------------------------------------------------------------------------
// 常量
//
// 实测设备：HUAWEI BLK-AL80 / Android 12 / SDK 31，下列段名与字段名已按真机对齐。
// ---------------------------------------------------------------------------

/** Operit 本体包名（家机）。 */
const OPERIT_PKG = 'com.ai.assistance.operit';

/** 默认观测名单：R1 两个 + R2 两个 + 家机本体。 */
const DEFAULT_PKGS = rules.LOOSE_APPS
  .concat(rules.DAILY_CAP_APPS)
  .concat([OPERIT_PKG]);

/** 事件流只取这几类：前后台切换 + 亮灭屏 + 锁屏。 */
const EVENT_TYPES = 'ACTIVITY_RESUMED|ACTIVITY_PAUSED|SCREEN_INTERACTIVE|SCREEN_NON_INTERACTIVE|KEYGUARD_SHOWN|KEYGUARD_HIDDEN';

/** 事件尾部默认取多少行（实测 120 行 ≈ 23.5 KB）。 */
const EVENT_TAIL = 120;

// ---------------------------------------------------------------------------
// Shell 收口
// ---------------------------------------------------------------------------

/**
 * 跑一条 shell 命令，统一成 { ok, output, exitCode, error }。
 * 宿主抛错（错误对象带 .data）一律转成 ok:false，不向上炸。
 * @param {string} command - 完整命令
 * @returns {Promise<object>} { ok, output, exitCode, error }
 */
async function runShell(command) {
  const cmd = command === undefined || command === null ? '' : String(command).trim();
  if (!cmd) {
    return { ok: false, output: '', exitCode: -1, error: '命令为空' };
  }
  if (typeof Tools === 'undefined' || !Tools || !Tools.System || typeof Tools.System.shell !== 'function') {
    return { ok: false, output: '', exitCode: -1, error: 'Tools.System.shell 不可用' };
  }
  try {
    const result = await Tools.System.shell(cmd);
    const output = typeof result === 'string'
      ? result
      : (result && typeof result.output === 'string' ? result.output : '');
    const exitCode = result && typeof result.exitCode === 'number' ? result.exitCode : -1;
    return { ok: true, output, exitCode, error: '' };
  } catch (error) {
    const data = error && error.data ? error.data : null;
    return {
      ok: false,
      output: data && typeof data.output === 'string' ? data.output : '',
      exitCode: data && typeof data.exitCode === 'number' ? data.exitCode : -1,
      error: error && error.message ? String(error.message) : String(error)
    };
  }
}

// ---------------------------------------------------------------------------
// 时间工具
// ---------------------------------------------------------------------------

/** 时区偏移缓存（毫秒）；null 表示还没取到。 */
let tzOffset = null;

/**
 * 从 Java 桥取设备时区偏移。QuickJS 的 Date 本地方法可能按 UTC 走，所以不能信 new Date()。
 * @returns {number|null} 偏移毫秒；取不到返回 null
 */
function javaOffset() {
  try {
    const timezone = Java.callStatic('java.util.TimeZone', 'getDefault');
    const value = Number(timezone.getOffset(Date.now()));
    if (isFinite(value)) {
      return value;
    }
  } catch (error) {
    // Java 桥不可用时落到 shell 兜底
  }
  return null;
}

/**
 * 取设备时区偏移，两条路：Java 桥优先，拿不到再读 shell 的 date +%z（形如 +0800）。
 * 结果缓存；两条都失败按 0（UTC）处理，此时时间戳会整体偏移，窗口判断会失准，日志里要能看出来。
 * @returns {Promise<number>} 偏移毫秒
 */
async function currentOffset() {
  if (tzOffset !== null) {
    return tzOffset;
  }
  const viaJava = javaOffset();
  if (viaJava !== null) {
    tzOffset = viaJava;
    return tzOffset;
  }
  const zone = await runShell('date +%z');
  const hit = (zone.output || '').trim().match(/^([+-])(\d{2})(\d{2})$/);
  if (hit) {
    const sign = hit[1] === '-' ? -1 : 1;
    tzOffset = sign * (Number(hit[2]) * 3600 + Number(hit[3]) * 60) * 1000;
    return tzOffset;
  }
  tzOffset = 0;
  return tzOffset;
}

/**
 * 取设备当天的日期串，形如 2026-12-13。走 shell 的 date，避免宿主时钟与设备时钟不一致。
 * @returns {Promise<string>} 日期串；失败返回空串
 */
async function todayText() {
  const result = await runShell('date +%Y-%m-%d');
  const text = (result.output || '').trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : '';
}

/**
 * 把 h:mm:ss 或 mm:ss 转成毫秒。
 * @param {string} text - "2:21:51" / "43:16"
 * @returns {number} 毫秒；格式不对返回 -1
 */
function msFromHms(text) {
  const parts = String(text || '').split(':');
  if (parts.length < 2 || parts.length > 3) {
    return -1;
  }
  const nums = parts.map(function (item) { return Number(item); });
  for (let i = 0; i < nums.length; i += 1) {
    if (!isFinite(nums[i]) || nums[i] < 0) {
      return -1;
    }
  }
  if (parts.length === 3) {
    return (nums[0] * 3600 + nums[1] * 60 + nums[2]) * 1000;
  }
  return (nums[0] * 60 + nums[1]) * 1000;
}

/**
 * 把设备本地时间（日期 + 时分秒）转成 epoch 毫秒。
 * 用 Date.UTC 减时区偏移，绕开 QuickJS 本地时区不可靠的问题。
 * @param {string} date - YYYY-MM-DD
 * @param {string} clock - HH:MM:SS
 * @param {number} offset - 设备时区偏移（毫秒），由 currentOffset 取
 * @returns {number} epoch 毫秒；不合法返回 -1
 */
function localToEpoch(date, clock, offset) {
  const d = String(date || '').split('-');
  const t = String(clock || '').split(':');
  if (d.length !== 3 || t.length !== 3) {
    return -1;
  }
  const nums = [Number(d[0]), Number(d[1]), Number(d[2]), Number(t[0]), Number(t[1]), Number(t[2])];
  for (let i = 0; i < nums.length; i += 1) {
    if (!isFinite(nums[i])) {
      return -1;
    }
  }
  const utc = Date.UTC(nums[0], nums[1] - 1, nums[2], nums[3], nums[4], nums[5]);
  return utc - (Number(offset) || 0);
}

// ---------------------------------------------------------------------------
// 日聚合：In-memory daily stats
// ---------------------------------------------------------------------------

/**
 * 拼出日聚合命令：先截出第一个 In-memory daily 段（遇到 weekly 就退出，避开 user=128 的重复段），
 * 再按包名过滤。实测 5 个包约 8.5 KB。
 * @param {string[]} pkgs - 包名列表
 * @returns {string} 命令
 */
function buildDailyCmd(pkgs) {
  const pattern = (pkgs && pkgs.length ? pkgs : DEFAULT_PKGS)
    .map(function (item) { return String(item); })
    .join('|');
  return 'dumpsys usagestats'
    + ' | awk \'/^user=128/{exit} {print}\''
    + ' | awk \'/In-memory daily stats/{f=1} f{ if(/In-memory weekly stats/){exit} print }\''
    + ' | grep -E "^ *package=(' + pattern + ') "';
}

/**
 * 解析日聚合输出，取每个包的 totalTimeUsed。
 * @param {string} output - grep 后的文本
 * @param {string[]} pkgs - 关心的包名
 * @returns {object} { [pkg]: ms }，没取到的包不出现
 */
function parseDaily(output, pkgs) {
  const map = {};
  const wanted = pkgs && pkgs.length ? pkgs : DEFAULT_PKGS;
  const lines = String(output || '').split('\n');
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const name = line.match(/^ *package=([^ ]+) /);
    if (!name || wanted.indexOf(name[1]) < 0 || map[name[1]] !== undefined) {
      continue;
    }
    const used = line.match(/totalTimeUsed="([0-9:]+)"/);
    if (!used) {
      continue;
    }
    const ms = msFromHms(used[1]);
    if (ms >= 0) {
      map[name[1]] = ms;
    }
  }
  return map;
}

/**
 * 取指定包今天的累计前台毫秒，与「健康使用手机」同一数据源。
 *
 * 调用者: watch.tick（R2 日上限）、watch.today_report、usage_probe
 * 依赖: runShell + parseDaily
 * 失败表现: 整条命令失败 → 每个包返回 ok:false；命令成功但某包缺行 → 该包 ok:false。
 *
 * @param {string[]} pkgs - 包名列表，省略用 DEFAULT_PKGS
 * @returns {Promise<object>} { [pkg]: { ok, ms, error } }
 */
async function sampleFromDumpsys(pkgs) {
  const list = pkgs && pkgs.length ? pkgs : DEFAULT_PKGS;
  const result = await runShell(buildDailyCmd(list));
  const out = {};
  if (!result.ok) {
    list.forEach(function (pkg) {
      out[pkg] = { ok: false, ms: 0, error: result.error || 'dumpsys 执行失败' };
    });
    return out;
  }
  const map = parseDaily(result.output, list);
  list.forEach(function (pkg) {
    out[pkg] = map[pkg] === undefined
      ? { ok: false, ms: 0, error: '日聚合段里没有该包（可能今天没用过）' }
      : { ok: true, ms: map[pkg], error: '' };
  });
  return out;
}

// ---------------------------------------------------------------------------
// 事件流：近端前后台 / 亮灭屏
// ---------------------------------------------------------------------------

/**
 * 拼出事件流命令：按类型 + 今天 + 尾部 N 行。实测 120 行 ≈ 23.5 KB。
 * @param {string} today - 设备当天日期串，空则不加日期过滤
 * @param {number} [tail] - 尾部行数
 * @returns {string} 命令
 */
function buildEventsCmd(today, tail) {
  const n = Number(tail) > 0 ? Math.floor(Number(tail)) : EVENT_TAIL;
  let cmd = 'dumpsys usagestats'
    + ' | awk \'/^user=128/{exit} {print}\''
    + ' | grep -E "type=(' + EVENT_TYPES + ')"';
  const day = String(today || '').trim();
  if (day) {
    cmd += ' | grep "' + day + '"';
  }
  return cmd + ' | tail -' + n;
}

/**
 * 解析事件行。
 * 行样例:    time="2026-12-13 21:08:09" type=ACTIVITY_RESUMED package=com.tencent.mm class=...
 * @param {string} output - 原始文本
 * @param {number} offset - 设备时区偏移（毫秒）
 * @returns {object[]} [{ ts, type, pkg }]，已排序成时间升序，坏行跳过
 */
function parseEvents(output, offset) {
  const events = [];
  const re = /time="(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2})" type=([A-Z_]+)(?: package=([^\s]+))?/;
  const lines = String(output || '').split('\n');
  for (let i = 0; i < lines.length; i += 1) {
    const hit = lines[i].match(re);
    if (!hit) {
      continue;
    }
    const ts = localToEpoch(hit[1], hit[2], offset);
    if (ts < 0) {
      continue;
    }
    events.push({ ts: ts, type: hit[3], pkg: hit[4] || '' });
  }
  // 实测这份输出的时间顺序不保证（跨 user 段、跨 24h 窗口时是倒序），一律排序成升序再交出去
  events.sort(function (a, b) { return a.ts - b.ts; });
  return events;
}

/**
 * 取近 minutes 分钟内的事件流，供 R1/R3 的滚动窗口与 R5 的亮灭屏口径使用。
 *
 * 调用者: watch.tick、usage_probe
 * 依赖: runShell + parseEvents + nowText
 * 失败表现: 命令失败返回 ok:false、events 空数组，由 watch 决定降级（不编造用量）。
 *
 * @param {number} [minutes] - 回看多少分钟，默认 60
 * @param {number} [tail] - 尾部行数，默认 EVENT_TAIL
 * @returns {Promise<object>} { ok, events, bytes, error }
 */
async function recentEvents(minutes, tail) {
  const span = Number(minutes) > 0 ? Number(minutes) : 60;
  const today = await todayText();
  const offset = await currentOffset();
  const result = await runShell(buildEventsCmd(today, tail));
  if (!result.ok) {
    return { ok: false, events: [], bytes: 0, error: result.error || '事件流命令失败' };
  }
  const all = parseEvents(result.output, offset);
  const from = Date.now() - span * 60 * 1000;
  const kept = all.filter(function (item) { return item.ts >= from; });
  return { ok: true, events: kept, bytes: (result.output || '').length, error: '' };
}

// ---------------------------------------------------------------------------
// 屏幕状态
// ---------------------------------------------------------------------------

/**
 * 屏幕是否亮着：读 dumpsys power 的 mWakefulness。
 * 读不到按 true 处理（宁可多算一个 tick，也别把真实使用漏掉）。
 * @returns {Promise<boolean>} 亮着 true
 */
async function screenAwake() {
  const result = await runShell('dumpsys power | grep -m1 mWakefulness');
  const text = (result.output || '').toLowerCase();
  if (!text) {
    return true;
  }
  return text.indexOf('mWakefulness=awake') >= 0 || text.indexOf('mwakfulness=awake') >= 0 || text.indexOf('awake') >= 0;
}

// ---------------------------------------------------------------------------
// 时间线聚合（仍为占位，等商谈）
// ---------------------------------------------------------------------------

/**
 * 把事件数组拼成区间，返回每个包的前台区间列表。
 *
 * 拼法：RESUMED 开区间，遇到下一个 RESUMED / PAUSED / SCREEN_NON_INTERACTIVE 收区间。
 * 末条 RESUMED 若到现在仍未收，按 now 收。
 *
 * TODO: 占位待商谈 —— 重复 RESUMED、乱序、跨 0 点怎么处理。
 *
 * @param {object[]} events - 时间线事件，按时间升序
 * @param {number} now - 当前时间戳
 * @returns {object} { [pkg]: [{start, end}] }
 */
function buildIntervals(events, now) {
  throw new Error('TODO: 未实现 —— 收区间规则与畸形事件（重复 RESUMED、乱序）待商谈');
}

/**
 * 某应用在 [now - windowMs, now] 内的前台毫秒数。
 *
 * TODO: 占位待商谈 —— 与区间求交，跨 0 点窗口按「只算今天」处理。
 *
 * @param {string} pkg - 包名
 * @param {number} windowMs - 窗口长度（毫秒）
 * @param {number} now - 当前时间戳
 * @param {object[]} events - 当日事件流
 * @returns {number} 毫秒
 */
function windowMs(pkg, windowMs, now, events) {
  throw new Error('TODO: 未实现 —— 与区间求交');
}

/**
 * 某应用当日（0 点起）累计前台毫秒数。
 *
 * TODO: 占位待商谈 —— 事件流只留尾部，日累计应该以 sampleFromDumpsys 为准，本函数可能取消。
 *
 * @param {string} pkg - 包名
 * @param {number} now - 当前时间戳
 * @param {object[]} events - 当日事件流
 * @returns {number} 毫秒
 */
function todayMs(pkg, now, events) {
  throw new Error('TODO: 未实现 —— 日累计请走 sampleFromDumpsys');
}

// ---------------------------------------------------------------------------
// 探针
// ---------------------------------------------------------------------------

/**
 * 一次性探针：打印三条实测结论，给真机验用。
 *
 * 回报内容：
 *   1) 权限：appops get com.ai.assistance.operit GET_USAGE_STATS
 *   2) 日聚合：5 个包的 totalTimeUsed（与「健康使用手机」应一致）与回传字节数
 *   3) 事件流：今天的事件条数、首末时间、类型分布与回传字节数
 *   4) 亮灭屏：mWakefulness 判定结果
 *
 * 调用者: AI（watchtower:usage_probe）、面板
 * 依赖: sampleFromDumpsys / recentEvents / screenAwake / runShell
 *
 * @param {object} [params] - 预留，可传 { minutes }
 * @returns {Promise<object>} { ok, today, perm, daily, events, screen, error }
 */
async function usage_probe(params) {
  const opts = params || {};
  const report = { ok: true, today: '', perm: '', daily: {}, events: {}, screen: true, error: '' };
  try {
    report.today = await todayText();

    const appops = await runShell('appops get ' + OPERIT_PKG + ' GET_USAGE_STATS');
    report.perm = (appops.output || '').trim() || (appops.error || '取不到 appops');

    const daily = await sampleFromDumpsys(DEFAULT_PKGS);
    const dailyText = [];
    DEFAULT_PKGS.forEach(function (pkg) {
      const item = daily[pkg] || { ok: false, ms: 0, error: '未取到' };
      dailyText.push({ pkg: pkg, ok: item.ok, ms: item.ms, min: item.ok ? Math.round(item.ms / 60000) : -1, error: item.error });
    });
    report.daily = dailyText;

    const events = await recentEvents(opts.minutes, EVENT_TAIL);
    const counts = {};
    events.events.forEach(function (item) {
      counts[item.type] = (counts[item.type] || 0) + 1;
    });
    report.events = {
      ok: events.ok,
      count: events.events.length,
      bytes: events.bytes,
      types: counts,
      first: events.events.length ? events.events[0].ts : 0,
      last: events.events.length ? events.events[events.events.length - 1].ts : 0,
      error: events.error
    };

    report.screen = await screenAwake();
  } catch (error) {
    report.ok = false;
    report.error = error && error.message ? String(error.message) : String(error);
  }
  return report;
}

// ---------------------------------------------------------------------------
// 导出
// ---------------------------------------------------------------------------

exports.OPERIT_PKG = OPERIT_PKG;
exports.DEFAULT_PKGS = DEFAULT_PKGS;
exports.sampleFromDumpsys = sampleFromDumpsys;
exports.recentEvents = recentEvents;
exports.screenAwake = screenAwake;
exports.buildIntervals = buildIntervals;
exports.windowMs = windowMs;
exports.todayMs = todayMs;
exports.usage_probe = usage_probe;
