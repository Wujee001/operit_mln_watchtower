// ============================================================================
// 观测主流程模块
//
// 子包入口：声明并实现 AI 可调用的 4 个工具（watch_tick / today_report / list_hits /
// read_logs），同时挂宿主前台事件钩子。一条巡检 = 取时间线 → 算窗口 → 跑规则 →
// 频控 → 交给 report 投递；本模块只编排，不做判定也不写文案。
//
// 作者：      @Wujee001
// 创建日期：  2026-12-13
// 版本：      1.0.0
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
                "zh": "列出今天的触发记录与待投递队列：谁、哪条规则、触发时窗口用量、发过几次。用于你自己判断要不要锁、锁多久。",
                "en": "List today's hits and the pending delivery queue: app, rule, window usage at trigger, how many times sent. Use it to decide whether and how long to lock."
            },
            "parameters": []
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
async function onForeground(payload) {
  throw new Error('TODO: 未实现 —— 追加 enter/leave，异常只记日志不抛');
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
  throw new Error('TODO: 未实现 —— 编排壳，判定全部下沉到 rules');
}

/**
 * AI 工具入口：跑一轮巡检。
 * @param {object} params - { reason }
 * @returns {Promise<object>} tick 结果
 */
async function watch_tick(params) {
  throw new Error('TODO: 未实现 —— 取 params.reason 后转 tick');
}

/**
 * AI 工具入口：今天的账。
 * @param {object} params - 本工具无参数
 * @returns {Promise<object>} 各应用时长与计数
 */
async function today_report(params) {
  throw new Error('TODO: 未实现 —— 只读，不改状态');
}

/**
 * AI 工具入口：今天触发了什么、还有谁没投递。
 * @param {object} params - 本工具无参数
 * @returns {Promise<object>} 触发记录与队列
 */
async function list_hits(params) {
  throw new Error('TODO: 未实现');
}

/**
 * AI 工具入口：读日志尾。
 * @param {object} params - { lines }
 * @returns {Promise<object>} { lines: string[] }
 */
async function read_logs(params) {
  throw new Error('TODO: 未实现 —— 转 logger.readTail');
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
exports.tick = tick;
exports.watch_tick = watch_tick;
exports.today_report = today_report;
exports.list_hits = list_hits;
exports.read_logs = read_logs;
exports.usage_probe = usage_probe;
