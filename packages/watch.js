// ============================================================================
// 观测主流程模块
//
// 子包入口：声明并实现 AI 可调用的 6 个工具（watch_tick / today_report / list_hits /
// take_pending / read_logs / usage_probe），同时挂宿主前台事件钩子。一条巡检 = 取事件流 →
// 算窗口 → 跑规则 → 频控 → 入队与投递；本模块只编排，不做判定也不写文案。
//
// 作者：      @Wujee001
// 创建日期：  2026-12-13
// 版本：      1.2.0（2026-12-13 落全链路：6 个工具、降频闸、队列、面板数据口）
//
// 许可证：MIT License, Copyright (c) 2026 Wujee001
// ============================================================================
/* METADATA
{
    "name": "watchtower",
    "display_name": { "zh": "瞭望塔", "en": "Watchtower" },
    "description": {
        "zh": "只观测的应用时长监视器。按前台事件记时间线，算 45 分钟 / 30 分钟窗口与当日累计，命中就报给你；锁不锁由你决定。",
        "en": "Observation-only app time monitor. Builds a foreground timeline, computes rolling windows and daily totals, reports hits to you. Locking is your call."
    },
    "enabledByDefault": true,
    "category": "System",
    "tools": [
        {
            "name": "watch_tick",
            "description": {
                "zh": "跑一轮巡检：读今日时间线、算各应用窗口与日累计、按三条规则判定、过频控后投递提示。定时工作流每 15 分钟调用一次，也可手动调。",
                "en": "Run one sweep: read today's timeline, compute windows and daily totals, apply the three rules, pass rate limiting, then deliver. Call every 15 minutes or manually."
            },
            "parameters": [
                {
                    "name": "reason",
                    "description": { "zh": "触发来源，写进日志用，如 schedule / manual / foreground", "en": "Trigger source for the log, e.g. schedule / manual / foreground." },
                    "type": "string",
                    "required": false
                }
            ]
        },
        {
            "name": "today_report",
            "description": {
                "zh": "看今天的账：每个被统计应用的前台总时长、45 分钟与 30 分钟窗口内的用量、已提示次数、当前是否在名单上。只读，不改任何状态。",
                "en": "Today's ledger: per-app foreground total, rolling 45/30-minute usage, hit counts, and current registration state. Read-only."
            },
            "parameters": []
        },
        {
            "name": "list_hits",
            "description": {
                "zh": "列出今天的触发记录与待投递队列：谁、哪条规则、触发时窗口用量、发过几次。用于你自己判断要不要锁、锁多久。本插件没有白名单，只有 13 项系统黑名单，跟锁插件的名单无关。",
                "en": "List today's hits and the pending delivery queue: app, rule, window usage at trigger, how many times sent. Use it to decide whether and how long to lock."
            },
            "parameters": []
        },
        {
            "name": "take_pending",
            "description": {
                "zh": "把待投递队列取走：返回队列里还没被家机看过的命中（带现成文案），取走即出队，不会重复。建议每轮对话开头先调一次，队列空了就返回 0 条。",
                "en": "Drain the pending queue: returns hits the agent has not seen yet, with ready-made messages; taken items leave the queue. Call at the start of each turn."
            },
            "parameters": [
                {
                    "name": "limit",
                    "description": { "zh": "这次最多取几条，默认 10", "en": "Max items to take, default 10." },
                    "type": "string",
                    "required": false
                }
            ]
        },
        {
            "name": "read_logs",
            "description": {
                "zh": "读日志尾部，排查钩子漏事件、dumpsys 解析失败、投递失败用。",
                "en": "Read the log tail to debug missed events, dumpsys parse failures, and delivery failures."
            },
            "parameters": [
                {
                    "name": "lines",
                    "description": { "zh": "要多少行，默认 50，最多 200", "en": "How many lines, default 50, max 200." },
                    "type": "string",
                    "required": false
                }
            ]
        },
        {
            "name": "usage_probe",
            "description": {
                "zh": "一次性探针：把「使用情况访问权限」、日聚合段取到的各应用今日时长、近端事件流的条数与类型、亮灭屏判定，一次全打出来。只读诊断，用来确认取数路子通不通。",
                "en": "One-shot probe: dumps the usage-access permission, today's per-app totals from the daily aggregate section, the recent event stream size and types, and the wakefulness verdict. Read-only diagnostics."
            },
            "parameters": [
                {
                    "name": "minutes",
                    "description": { "zh": "事件流回看多少分钟，默认 60", "en": "How many minutes of events to look back, default 60." },
                    "type": "string",
                    "required": false
                }
            ]
        }
    ]
}
*/

'use strict';

const logger = require('./logger');
const store = require('./store');
const usage = require('./usage');
const rules = require('./rules');
const report = require('./report');

// ---------------------------------------------------------------------------
// 降频
//
// tick 有两个入口：工作流 schedule（15 分钟一次）+ 前台钩子（每次切回 Operit 都会响）。
// 钩子太勤，这里加一道闸：距上次 tick 不足 5 分钟就跳过，只记日志。manual 不受限。
// ---------------------------------------------------------------------------

/** 两次 tick 的最小间隔。 */
const MIN_TICK_GAP_MS = 5 * 60 * 1000;

/** 上次成功开跑的 tick 时间戳；0 表示还没跑过。进程内，丢了无所谓。 */
let lastTickAt = 0;

/** 已经清过旧文件的当日键，避免一天反复扫目录。 */
let prunedDay = '';

/** 待投递队列上限；超出丢最老的，防止没人取时无限膨胀。 */
const PENDING_CAP = 100;

/**
 * 这轮该不该跑。
 * @param {string} reason - schedule / foreground / manual
 * @param {number} [now] - 当前时间戳
 * @returns {object} { skip, gapMs }，skip 为 true 表示本轮跳过
 */
function shouldSkipTick(reason, now) {
  const at = Number(now) > 0 ? Number(now) : Date.now();
  if (String(reason || '') === 'manual' || lastTickAt <= 0) {
    return { skip: false, gapMs: 0 };
  }
  const gap = at - lastTickAt;
  return { skip: gap < MIN_TICK_GAP_MS, gapMs: gap };
}

/**
 * 标记本轮已开跑。
 * @param {number} [now] - 当前时间戳
 * @returns {void}
 */
function markTick(now) {
  lastTickAt = Number(now) > 0 ? Number(now) : Date.now();
}

// ---------------------------------------------------------------------------
// 钩子
// ---------------------------------------------------------------------------

/**
 * 宿主前台事件回调：只记事件，不判定。
 *
 * 每次应用切到前台追加一条 enter(pkg)；同时补一条上一条的 leave，保证区间闭合。
 * 灭屏/亮屏事件若宿主不提供，就靠 watch_tick 读 dumpsys power 近似，误差最多一个 tick。
 *
 * @param {object} payload - 宿主传入 { event, eventPayload, pluginId }
 * @returns {Promise<void>}
 */
/** 上一次记录的前台包名，用来补 leave。 */
let lastForegroundPkg = '';

/**
 * 宿主前台事件回调：记一条 enter（并补上一条 leave），再顺手跑一轮 tick。
 *
 * 灭屏/亮屏事件宿主不提供，靠 tick 读 dumpsys power 近似，误差最多一个周期。
 *
 * @param {object} payload - 宿主传入 { event, eventPayload, pluginId }
 * @returns {Promise<void>}
 */
async function onForeground(payload) {
  const raw = payload || {};
  const data = raw.eventPayload || raw.payload || raw;
  const pkg = String((data && (data.packageName || data.pkg)) || '');
  try {
    const now = Date.now();
    const offset = await usage.currentOffset();
    const key = store.dayKey(now, offset);
    if (lastForegroundPkg && lastForegroundPkg !== pkg) {
      await store.appendTimeline({ kind: 'leave', pkg: lastForegroundPkg, ts: now, day: key });
    }
    if (pkg) {
      await store.appendTimeline({ kind: 'enter', pkg: pkg, ts: now, day: key });
      lastForegroundPkg = pkg;
    }
  } catch (error) {
    logger.warn('前台钩子记时间线失败：' + (error && error.message ? error.message : error));
  }
  try {
    await tick('foreground');
  } catch (error) {
    logger.warn('前台钩子触发 tick 失败：' + (error && error.message ? error.message : error));
  }
}

// ---------------------------------------------------------------------------
// 主流程
// ---------------------------------------------------------------------------

/**
 * 一轮巡检。
 *
 * 顺序固定：读时间线 → 拼区间 → 算窗口与日累计 → rules.verdict → rules.shouldRate
 * → report.buildMessage → report.deliver → 回写计数 → 记日志。
 * 任何一步取数失败只降级（少报），不许编造用量。
 *
 * @param {string} [reason] - 触发来源
 * @returns {Promise<object>} { ok, hits, delivered, skipped }
 */
async function tick(reason) {
  const why = String(reason || 'schedule');
  const gate = shouldSkipTick(why);
  if (gate.skip) {
    logger.debug('tick 跳过：距上次 ' + Math.round(gate.gapMs / 1000) + ' 秒');
    return { ok: true, hits: [], delivered: 0, skipped: 'gap', gapMs: gate.gapMs };
  }
  markTick();

  const now = Date.now();
  const offset = await usage.currentOffset();
  const key = store.dayKey(now, offset);
  const dayStart = usage.localToEpoch(key, '00:00:00', offset);

  // 换日后的第一轮顺手清旧文件，一天只清一次
  if (prunedDay !== key) {
    prunedDay = key;
    try {
      const removed = await store.pruneOld(key);
      if (removed > 0) {
        logger.info('清理旧文件 ' + removed + ' 个');
      }
    } catch (error) {
      logger.warn('清理旧文件失败：' + (error && error.message ? error.message : error));
    }
  }

  const events = await usage.recentEvents(60);
  if (!events.ok) {
    logger.warn('tick 降级：事件流取数失败 —— ' + events.error);
  }
  const daily = await usage.sampleFromDumpsys('*');
  const intervals = usage.buildIntervals(events.events, now);

  // 候选包 = 日聚合里取到数的 + 近端出现过前台的，两边去重后排除系统壳
  const apps = {};
  const seen = {};
  Object.keys(daily).forEach(function (pkg) {
    if (daily[pkg] && daily[pkg].ok) {
      seen[pkg] = true;
    }
  });
  Object.keys(intervals).forEach(function (pkg) { seen[pkg] = true; });
  Object.keys(seen).forEach(function (pkg) {
    if (rules.classify(pkg) === 'excluded') {
      return;
    }
    const snap = daily[pkg];
    apps[pkg] = {
      label: rules.labelOf(pkg),
      window45: usage.windowMs(pkg, 45 * 60 * 1000, now, intervals),
      window30: usage.windowMs(pkg, 30 * 60 * 1000, now, intervals),
      todayMs: snap && snap.ok ? snap.ms : usage.todayMs(pkg, dayStart, now, intervals)
    };
  });

  const hits = rules.verdict({ apps: apps }, now);
  const snapshot = await store.readSnapshot(key);
  snapshot.day = key;
  snapshot.updatedAt = now;
  snapshot.apps = snapshot.apps && typeof snapshot.apps === 'object' ? snapshot.apps : {};
  snapshot.pending = Array.isArray(snapshot.pending) ? snapshot.pending : [];
  snapshot.hits = Array.isArray(snapshot.hits) ? snapshot.hits : [];

  let queued = 0;
  let delivered = 0;
  let skipped = 0;
  snapshot.offset = offset;
  for (let i = 0; i < hits.length; i += 1) {
    const hit = hits[i];
    const rec = snapshot.apps[hit.pkg] || {};
    if (!rules.shouldRate(rec, now)) {
      skipped += 1;
      continue;
    }
    snapshot.apps[hit.pkg] = {
      lastHitTs: now,
      hitCount: (Number(rec.hitCount) || 0) + 1,
      lastKind: hit.kind
    };
    snapshot.hits.push({ pkg: hit.pkg, label: hit.label, kind: hit.kind, windowMs: hit.windowMs, usedMs: hit.usedMs, limitMs: hit.limitMs, todayMs: hit.todayMs, at: now });
    snapshot.pending.push({ pkg: hit.pkg, label: hit.label, kind: hit.kind, windowMs: hit.windowMs, usedMs: hit.usedMs, limitMs: hit.limitMs, todayMs: hit.todayMs, at: now });
    queued += 1;
    const text = report.buildMessage(hit, snapshot);
    const sent = await report.deliver(text, { pkg: hit.pkg, kind: hit.kind });
    if (sent && sent.ok) {
      delivered += 1;
    }
    logger.info('命中 ' + hit.kind + ' ' + hit.pkg + ' 用量 ' + Math.round(hit.usedMs / 60000) + ' 分钟');
  }
  if (snapshot.hits.length > 200) {
    snapshot.hits = snapshot.hits.slice(-200);
  }
  // 队列留上限：真机上没人取的时候，它只涨不降，不能无限占地方
  if (snapshot.pending.length > PENDING_CAP) {
    snapshot.pending = snapshot.pending.slice(-PENDING_CAP);
  }

  try {
    await store.writeSnapshot(key, snapshot);
  } catch (error) {
    logger.warn('tick 快照写盘失败：' + (error && error.message ? error.message : error));
  }

  return {
    ok: events.ok,
    day: key,
    hits: hits.map(function (hit) { return { pkg: hit.pkg, kind: hit.kind, usedMin: Math.round(hit.usedMs / 60000), limitMin: Math.round(hit.limitMs / 60000) }; }),
    delivered: delivered,
    queued: queued,
    skipped: skipped,
    events: { ok: events.ok, count: events.events.length, bytes: events.bytes, error: events.error }
  };
}

/**
 * AI 工具入口：跑一轮巡检。
 * @param {object} params - { reason }
 * @returns {Promise<object>} tick 结果
 */
async function watch_tick(params) {
  const opts = params || {};
  const reason = String(opts.reason || 'manual');
  return tick(reason);
}

/**
 * AI 工具入口：今天的账。
 * @param {object} params - 本工具无参数
 * @returns {Promise<object>} 各应用时长与计数
 */
async function today_report(params) {
  const now = Date.now();
  const offset = await usage.currentOffset();
  const key = store.dayKey(now, offset);
  const daily = await usage.sampleFromDumpsys('*');
  const events = await usage.recentEvents(60);
  const intervals = usage.buildIntervals(events.events, now);
  const snapshot = await store.readSnapshot(key);
  const counted = snapshot.apps && typeof snapshot.apps === 'object' ? snapshot.apps : {};
  const queue = Array.isArray(snapshot.pending) ? snapshot.pending : [];

  const seen = {};
  Object.keys(daily).forEach(function (pkg) { if (daily[pkg] && daily[pkg].ok) { seen[pkg] = true; } });
  Object.keys(intervals).forEach(function (pkg) { seen[pkg] = true; });
  Object.keys(counted).forEach(function (pkg) { seen[pkg] = true; });
  Object.keys(queue).forEach(function (i) { if (queue[i] && queue[i].pkg) { seen[queue[i].pkg] = true; } });

  const rows = [];
  Object.keys(seen).forEach(function (pkg) {
    if (rules.classify(pkg) === 'excluded') {
      return;
    }
    const snap = daily[pkg];
    const rec = counted[pkg] || {};
    rows.push({
      pkg: pkg,
      label: rules.labelOf(pkg),
      todayMin: snap && snap.ok ? Math.round(snap.ms / 60000) : Math.round(usage.todayMs(pkg, usage.localToEpoch(key, '00:00:00', offset), now, intervals) / 60000),
      window45Min: Math.round(usage.windowMs(pkg, 45 * 60 * 1000, now, intervals) / 60000),
      window30Min: Math.round(usage.windowMs(pkg, 30 * 60 * 1000, now, intervals) / 60000),
      hitCount: Number(rec.hitCount) || 0,
      lastHitMin: rec.lastHitTs ? Math.round((now - Number(rec.lastHitTs)) / 60000) : -1
    });
  });
  rows.sort(function (a, b) { return b.todayMin - a.todayMin; });

  return {
    ok: events.ok,
    day: key,
    apps: rows,
    pending: queue.length,
    events: { ok: events.ok, count: events.events.length, error: events.error }
  };
}

/**
 * AI 工具入口：今天触发了什么、还有谁没投递。
 * @param {object} params - 本工具无参数
 * @returns {Promise<object>} 触发记录与队列
 */
async function list_hits(params) {
  const now = Date.now();
  const offset = await usage.currentOffset();
  const key = store.dayKey(now, offset);
  const snapshot = await store.readSnapshot(key);
  const hits = Array.isArray(snapshot.hits) ? snapshot.hits : [];
  const pending = Array.isArray(snapshot.pending) ? snapshot.pending : [];
  return {
    ok: true,
    day: key,
    total: hits.length,
    hits: hits.map(function (item) {
      return {
        pkg: item.pkg,
        kind: item.kind,
        usedMin: Math.round(Number(item.usedMs || 0) / 60000),
        limitMin: Math.round(Number(item.limitMs || 0) / 60000),
        todayMin: Math.round(Number(item.todayMs || 0) / 60000),
        minutesAgo: Math.round((now - Number(item.at || now)) / 60000)
      };
    }),
    pending: pending.length
  };
}

/**
 * AI 工具入口：读日志尾。
 * @param {object} params - { lines }
 * @returns {Promise<object>} { lines: string[] }
 */
async function read_logs(params) {
  const opts = params || {};
  const want = Number(opts.lines) > 0 ? Math.min(Math.floor(Number(opts.lines)), 200) : 50;
  const lines = await logger.readTail(logger.logPath(), want);
  return { ok: true, path: logger.logPath(), count: lines.length, lines: lines };
}

/**
 * AI 工具入口：取走待投递队列。
 *
 * 队列里的记录 already 带着触发时刻的用量，这里顺手把文案一起拼好，家机拿到就能读。
 * 取走即出队，不会重复；队列为空返回 0 条。
 *
 * @param {object} params - { limit }
 * @returns {Promise<object>} { ok, count, items }
 */
async function take_pending(params) {
  const opts = params || {};
  const limit = Number(opts.limit) > 0 ? Math.floor(Number(opts.limit)) : 10;
  const offset = await usage.currentOffset();
  const taken = await report.takePending(limit, offset);
  const items = taken.map(function (item) {
    return {
      pkg: item.pkg,
      label: item.label || item.pkg,
      kind: item.kind,
      text: report.buildMessage({
        pkg: item.pkg,
        label: item.label,
        kind: item.kind,
        windowMs: item.windowMs,
        usedMs: item.usedMs,
        limitMs: item.limitMs,
        todayMs: item.todayMs,
        now: item.at
      }, { offset: offset }),
      at: item.at
    };
  });
  return { ok: true, count: items.length, items: items };
}

/**
 * AI 工具入口：一次性探针。
 *
 * 只读，不写盘、不投递；把权限、日聚合、事件流、亮灭屏一次打出来，供真机验取数路子。
 *
 * @param {object} params - { minutes }，省略按 60 分钟
 * @returns {Promise<object>} usage.usage_probe 的返回
 */
async function usage_probe(params) {
  const opts = params || {};
  const minutes = Number(opts.minutes) > 0 ? Number(opts.minutes) : 60;
  return usage.usage_probe({ minutes: minutes });
}

// ---------------------------------------------------------------------------
// 导出
// ---------------------------------------------------------------------------

exports.onForeground = onForeground;
exports.shouldSkipTick = shouldSkipTick;
exports.markTick = markTick;
exports.tick = tick;
exports.watch_tick = watch_tick;
exports.today_report = today_report;
exports.list_hits = list_hits;
exports.take_pending = take_pending;
exports.read_logs = read_logs;
exports.usage_probe = usage_probe;
