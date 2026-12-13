// ============================================================================
// 投递模块
//
// 把命中事实写成一段话，交给家机；不判断该不该锁，也不给建议语气，只报观测。
// 两条通道：系统通知（人看）+ 待投递队列（家机取）；哪条通就走哪条，失败降级不抛。
// 只被 watch.js 调用；不读时间线、不算时长。
//
// 作者：      @Wujee001
// 创建日期：  2026-12-13
// 版本：      1.0.0
//
// 许可证：MIT License, Copyright (c) 2026 Wujee001
// ============================================================================

'use strict';

// ---------------------------------------------------------------------------
// 文案
// ---------------------------------------------------------------------------

/**
 * 生成给家机的那段话。
 *
 * 形态示例：「[观测] 抖音 30 分钟内 22 分钟，今日 71 分钟，现在 21:07。锁不锁你定。」
 * 只带事实与时间，不带情绪、不给建议——判断权在家机。
 *
 * @param {object} hit - rules.verdict 的一条命中
 * @param {object} snapshot - 用量快照
 * @returns {string} 文案
 */
function buildMessage(hit, snapshot) {
  throw new Error('TODO: 未实现 —— 三种 kind 各一种句式，时间格式化与 logger 的时区取法一致');
}

// ---------------------------------------------------------------------------
// 投递
// ---------------------------------------------------------------------------

/**
 * 投递一条提示。
 *
 * 首通道：Tools.System.sendNotification；同时把记录塞进待投递队列（供家机来取）。
 * 插件内调不到 chat_with_agent 是既定风险，若哪天确认能调，再在这里加直投分支。
 *
 * @param {string} text - 文案
 * @param {object} [meta] - { pkg, kind }
 * @returns {Promise<object>} { ok: boolean, channel: string, error?: string }
 */
async function deliver(text, meta) {
  throw new Error('TODO: 未实现 —— 通知失败只记 WARN，队列写入优先保证');
}

/**
 * 家机来取：返回队列里未取走的记录并标记已取。
 * @param {number} [limit] - 最多取几条，默认 10
 * @returns {Promise<object[]>} 记录数组
 */
async function takePending(limit) {
  throw new Error('TODO: 未实现');
}

// ---------------------------------------------------------------------------
// 导出
// ---------------------------------------------------------------------------

exports.buildMessage = buildMessage;
exports.deliver = deliver;
exports.takePending = takePending;
