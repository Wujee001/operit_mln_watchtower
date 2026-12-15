// ============================================================================
// 用量计算模块
//
// 两个取数口：日累计走 dumpsys usagestats 的 In-memory daily 段（与「健康使用手机」同源），
// 滚动窗口走同一份输出里的 ACTIVITY_RESUMED / SCREEN_* 事件流（秒级时间戳）。
// 全量 dumpsys 是 13k 行 / 3MB，必须在设备侧用 awk/grep/tail 掐窄再回传（90 分钟桶 + 2000 行兜底，最坏约 260 KB）。
// 只被 watch.js 调用；本模块不判定、不落盘。
//
// 作者：      @Wujee001
// 创建日期：  2026-12-13（最近更新 2026-12-15）
// 版本：      1.2.5（2026-12-13 落两个取数口、区间聚合、usage_probe；时区统一由 logger 提供）
//
// 许可证：MIT License, Copyright (c) 2026 Wujee001
// ============================================================================

'use strict';

const rules = require('./rules');
const logger = require('./logger');

// ---------------------------------------------------------------------------
// 常量
//
// 实测设备：HUAWEI BLK-AL80 / Android 12 / SDK 31，下列段名与字段名已按真机对齐。
// ---------------------------------------------------------------------------

/** Operit 本体包名（家机）。 */
const OPERIT_PKG = 'com.ai.assistance.operit';

/** 默认名单：四个常用包 + 家机本体。只在省略名单或探针时用；tick 传 * 全收，判定对所有应用一视同仁。 */
const DEFAULT_PKGS = [
  'com.tencent.mm',
  'com.larus.nova',
  'com.deepseek.chat',
  'com.ss.android.ugc.aweme',
  OPERIT_PKG
];

/** 事件流只取这几类：前后台切换 + 亮灭屏 + 锁屏。 */
const EVENT_TYPES = 'ACTIVITY_RESUMED|ACTIVITY_PAUSED|SCREEN_INTERACTIVE|SCREEN_NON_INTERACTIVE|KEYGUARD_SHOWN|KEYGUARD_HIDDEN';

/** 事件取数的时间跨度：判定窗口（30 分钟）的三倍，给区间跨沿与 tick 间隔留余量。 */
const EVENT_LOOKBACK_MIN = 90;

/** 行数兜底：时间桶已把范围压到 90 分钟，这个上限只防极端密集一次吐太多。 */
const EVENT_LINE_CAP = 2000;

/** 硬排除包的 grep -v 模式：从 rules 的名单拼出来，名单只维护一处。 */
const EXCLUDED_PATTERN = rules.EXCLUDED_APPS
  .map(function (item) { return String(item).replace(/\./g, '\\.'); })
  .join('|');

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

/**
 * 取设备时区偏移（毫秒），直接复用 logger 的实现：Java 桥优先，失败回退 date +%z，结果缓存。
 * 全插件只留这一处时区定义，日志时间与判定时间不会各走一条链。
 * @returns {Promise<number>} 偏移毫秒
 */
async function currentOffset() {
  return logger.offsetAsync();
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
 * 传 '*' 表示不过滤，段里有什么要什么（真机上这一段本来就只有几个包，多不了多少字节）。
 * @param {string[]|string} pkgs - 包名列表，或 '*'
 * @returns {string} 命令
 */
function buildDailyCmd(pkgs) {
  const head = 'dumpsys usagestats'
    + ' | awk \'/^user=128/{exit} {print}\''
    + ' | awk \'/In-memory daily stats/{f=1} f{ if(/In-memory weekly stats/){exit} print }\'';
  if (pkgs === '*') {
    return head;
  }
  const pattern = (pkgs && pkgs.length ? pkgs : DEFAULT_PKGS)
    .map(function (item) { return String(item); })
    .join('|');
  return head + ' | grep -E "^ *package=(' + pattern + ') "';
}

/**
 * 解析日聚合输出，取每个包的 totalTimeUsed。
 * @param {string} output - grep 后的文本
 * @param {string[]|string} pkgs - 关心的包名，或 '*' 表示全收
 * @returns {object} { [pkg]: ms }，没取到的包不出现
 */
function parseDaily(output, pkgs) {
  const map = {};
  const all = pkgs === '*';
  const wanted = all ? [] : (pkgs && pkgs.length ? pkgs : DEFAULT_PKGS);
  const lines = String(output || '').split('\n');
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const name = line.match(/^ *package=([^ ]+) /);
    if (!name || (!all && wanted.indexOf(name[1]) < 0) || map[name[1]] !== undefined) {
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
 * 调用者: watch.tick（传 *，全包收）、watch.today_report、usage_probe
 * 依赖: runShell + parseDaily
 * 失败表现: 整条命令失败 → 每个包返回 ok:false；命令成功但某包缺行 → 该包 ok:false。
 *
 * @param {string[]} pkgs - 包名列表，省略用 DEFAULT_PKGS
 * @returns {Promise<object>} { [pkg]: { ok, ms, error } }
 */
async function sampleFromDumpsys(pkgs) {
  const all = pkgs === '*';
  const list = all ? [] : (pkgs && pkgs.length ? pkgs : DEFAULT_PKGS);
  const result = await runShell(buildDailyCmd(all ? '*' : list));
  const out = {};
  if (!result.ok) {
    if (all) {
      return out;
    }
    list.forEach(function (pkg) {
      out[pkg] = { ok: false, ms: 0, error: result.error || 'dumpsys 执行失败' };
    });
    return out;
  }
  const map = parseDaily(result.output, all ? '*' : list);
  if (all) {
    Object.keys(map).forEach(function (pkg) {
      out[pkg] = { ok: true, ms: map[pkg], error: '' };
    });
    return out;
  }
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
 * 两位补零。
 * @param {number} value - 数字
 * @returns {string} 两位字符串
 */
function pad2(value) {
  const n = Number(value);
  return n < 10 ? '0' + n : String(n);
}

/**
 * 由时间戳与偏移算出「日期 + 小时」桶键，形如 2026-12-14 23。
 * 事件行的时间是设备本地时间，所以必须带上设备日期，跨 0 点时靠它区分前一天。
 * @param {number} ts - 毫秒时间戳
 * @param {number} offset - 设备时区偏移（毫秒）
 * @returns {string} 桶键
 */
function hourKeyOf(ts, offset) {
  const d = new Date(Number(ts) + (Number(offset) || 0));
  return d.getUTCFullYear() + '-' + pad2(d.getUTCMonth() + 1) + '-' + pad2(d.getUTCDate())
    + ' ' + pad2(d.getUTCHours());
}

/**
 * 列出覆盖 [now - minutes, now] 的小时桶。
 * 每 15 分钟取一个样点、再按小时去重，保证首尾小时都在；90 分钟跨度最多 3 个桶。
 * 样点数随跨度增长（一天最多 97 个），回看超过一天的部分不再补桶。
 * @param {number} now - 当前时间戳
 * @param {number} minutes - 回看分钟数
 * @param {number} offset - 设备时区偏移（毫秒）
 * @returns {string[]} 桶键数组
 */
function hourKeys(now, minutes, offset) {
  const span = Number(minutes) > 0 ? Number(minutes) : EVENT_LOOKBACK_MIN;
  const from = Number(now) - span * 60 * 1000;
  const out = [];
  const steps = Math.min(Math.floor(span / 15) + 1, 97);
  for (let i = 0; i < steps; i += 1) {
    const ts = from + i * 15 * 60 * 1000;
    if (ts > Number(now)) {
      break;
    }
    const key = hourKeyOf(ts, offset);
    if (out.indexOf(key) < 0) {
      out.push(key);
    }
  }
  return out;
}

/**
 * 拼出事件流命令：按类型过滤 → 排掉硬排除包 → 只留覆盖区间的那几个小时 → 行数兜底。
 *
 * 为什么按小时而不是按行数：行数上限在高频时段只够十几分钟，窗口会被系统性低算；
 * 小时桶保证「时间够了」，行数上限只当保险，防止异常情况下一次吐几百 KB。
 *
 * @param {string[]} hours - hourKeys 产出的小时桶
 * @param {number} [tail] - 行数兜底，默认 EVENT_LINE_CAP
 * @returns {string} 命令
 */
function buildEventsCmd(hours, tail) {
  const n = Number(tail) > 0 ? Math.floor(Number(tail)) : EVENT_LINE_CAP;
  const wanted = Array.isArray(hours) && hours.length ? hours : [];
  let cmd = 'dumpsys usagestats'
    + ' | awk \'/^user=128/{exit} {print}\''
    + ' | grep -E "type=(' + EVENT_TYPES + ')"'
    + ' | grep -v -E "package=(' + EXCLUDED_PATTERN + ')"';
  if (wanted.length) {
    cmd += ' | grep -E "' + wanted.map(function (item) { return item + ':'; }).join('|') + '"';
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
 * 取近 minutes 分钟内的事件流，供滚动窗口与区间聚合使用。
 *
 * 调用者: watch.tick、watch.today_report、usage_probe
 * 依赖: runShell + hourKeys + parseEvents
 * 失败表现: 命令失败返回 ok:false、events 空数组，由 watch 决定降级（不编造用量）。
 * 口径: 按小时桶取数（默认 90 分钟，是 30 分钟窗的三倍），行数只做 2000 兜底；
 *       小时桶天然跨 0 点，凌晨的窗口不再缺前一天尾巴。
 *
 * @param {number} [minutes] - 回看多少分钟，默认 EVENT_LOOKBACK_MIN
 * @param {number} [tail] - 行数兜底，默认 EVENT_LINE_CAP
 * @returns {Promise<object>} { ok, events, bytes, error }
 */
async function recentEvents(minutes, tail) {
  const span = Number(minutes) > 0 ? Number(minutes) : EVENT_LOOKBACK_MIN;
  const now = Date.now();
  const offset = await currentOffset();
  const result = await runShell(buildEventsCmd(hourKeys(now, span, offset), tail));
  if (!result.ok) {
    return { ok: false, events: [], bytes: 0, error: result.error || '事件流命令失败' };
  }
  const all = parseEvents(result.output, offset);
  const from = now - span * 60 * 1000;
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
  // 实测输出形如 mWakefulness=Awake / mWakefulness=Asleep；统一小写后只认 awake
  return text.indexOf('awake') >= 0;
}

// ---------------------------------------------------------------------------
// 区间聚合（2026-12-13 已落地：buildIntervals 补 0 口径，windowMs 求交）
// ---------------------------------------------------------------------------

/**
 * 把事件数组拼成区间，返回每个包的前台区间列表。
 *
 * 拼法：RESUMED 开区间；遇到自己的 PAUSED / STOPPED、SCREEN_NON_INTERACTIVE、KEYGUARD_SHOWN，
 * 或者别的包 RESUMED（前台换人），都收区间。末条 RESUMED 若到现在仍未收，按 now 收。
 *
 * 补 0 口径（已定）：事件被 tail 截掉头部时，只有「看到 RESUMED」才开区间；只看到 PAUSED 的包不回填，
 * 那截被截掉的一段直接算 0。宁可漏报，不误报。
 * 重复 RESUMED：保持最早那个起点，不重置（否则会把整段会话缩水成最后一段）。
 * 乱序：调用方交进来前已由 parseEvents 排序，这里不再兜底。
 *
 * @param {object[]} events - 事件流（parseEvents 的输出），按时间升序
 * @param {number} now - 当前时间戳
 * @returns {object} { [pkg]: [{start, end}] }
 */
function buildIntervals(events, now) {
  const list = Array.isArray(events) ? events : [];
  const end = Number(now) > 0 ? Number(now) : Date.now();
  const open = {};
  const out = {};
  const closeAll = function (at) {
    Object.keys(open).forEach(function (pkg) {
      if (at > open[pkg]) {
        (out[pkg] = out[pkg] || []).push({ start: open[pkg], end: at });
      }
      delete open[pkg];
    });
  };
  for (let i = 0; i < list.length; i += 1) {
    const item = list[i];
    const ts = Number(item && item.ts);
    if (!isFinite(ts) || ts <= 0) {
      continue;
    }
    const type = String(item.type || '');
    const pkg = String(item.pkg || '');
    if (type === 'ACTIVITY_RESUMED' && pkg) {
      // 别的包 RESUMED 就说明前台已经换人了：先把除它以外的开区间按此刻收掉。
      // 单窗口手机上这本来就是事实；事件被 tail 截掉一段 PAUSED 时，靠这条兜住「上一个包一直开着」的虚高。
      // 分屏等真的并行场景会略微少算——沿用既定口径：宁可漏报，不误报。
      Object.keys(open).forEach(function (other) {
        if (other !== pkg && ts > open[other]) {
          (out[other] = out[other] || []).push({ start: open[other], end: ts });
          delete open[other];
        }
      });
      if (open[pkg] === undefined) {
        open[pkg] = ts;
      }
      continue;
    }
    if (type === 'ACTIVITY_PAUSED' || type === 'ACTIVITY_STOPPED') {
      if (pkg && open[pkg] !== undefined) {
        if (ts > open[pkg]) {
          (out[pkg] = out[pkg] || []).push({ start: open[pkg], end: ts });
        }
        delete open[pkg];
      }
      continue;
    }
    if (type === 'SCREEN_NON_INTERACTIVE' || type === 'KEYGUARD_SHOWN') {
      closeAll(ts);
    }
  }
  closeAll(end);
  return out;
}

/**
 * 某应用在 [now - windowMs, now] 内的前台毫秒数。
 *
 * @param {string} pkg - 包名
 * @param {number} window - 窗口长度（毫秒）
 * @param {number} now - 当前时间戳
 * @param {object[]|object} events - 事件流，或已算好的 buildIntervals 结果（省重复计算）
 * @returns {number} 毫秒
 */
function windowMs(pkg, window, now, events) {
  const len = Number(window) > 0 ? Number(window) : 0;
  const end = Number(now) > 0 ? Number(now) : Date.now();
  const from = end - len;
  const intervals = Array.isArray(events) ? buildIntervals(events, end) : (events || {});
  const list = intervals[String(pkg)] || [];
  let total = 0;
  for (let i = 0; i < list.length; i += 1) {
    const s = Math.max(Number(list[i].start) || 0, from);
    const e = Math.min(Number(list[i].end) || 0, end);
    if (e > s) {
      total += e - s;
    }
  }
  return total;
}

/**
 * 某应用自 dayStart 起的前台毫秒数（事件流兜底）。
 *
 * 口径：日累计优先用 sampleFromDumpsys（与系统同源）；本函数只在 dumpsys 取不到时兜底，
 * 且受 tail 行数限制，可能偏小。
 *
 * @param {string} pkg - 包名
 * @param {number} dayStart - 当天 0 点的 epoch 毫秒
 * @param {number} now - 当前时间戳
 * @param {object[]|object} events - 事件流，或 buildIntervals 结果
 * @returns {number} 毫秒
 */
function todayMs(pkg, dayStart, now, events) {
  const end = Number(now) > 0 ? Number(now) : Date.now();
  const start = Number(dayStart) > 0 ? Number(dayStart) : 0;
  return windowMs(pkg, end - start, end, events);
}

// ---------------------------------------------------------------------------
// 探针
// ---------------------------------------------------------------------------

/**
 * 一次性探针：打印四项实测结论，给真机验用。
 *
 * 回报内容：
 *   1) 权限：appops get com.ai.assistance.operit GET_USAGE_STATS
 *   2) 日聚合：5 个包的 totalTimeUsed（与「健康使用手机」应一致）与回传字节数
 *   3) 事件流：近 minutes 分钟内的条数、首末时间、类型分布与回传字节数
 *   4) 亮灭屏：mWakefulness 判定结果
 *
 * 调用者: AI（watchtower:usage_probe）；面板不经它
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

    const events = await recentEvents(opts.minutes, EVENT_LINE_CAP);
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

exports.sampleFromDumpsys = sampleFromDumpsys;
exports.recentEvents = recentEvents;
exports.buildIntervals = buildIntervals;
exports.windowMs = windowMs;
exports.todayMs = todayMs;
exports.usage_probe = usage_probe;
exports.currentOffset = currentOffset;
exports.localToEpoch = localToEpoch;
