// ============================================================================
// 面板模块
//
// Operit 工具箱面板入口（compose_dsl）：看今日各应用时长、当前命中、日志尾。
// 路径以插件包根为基准，由 main.js 的 registerToolboxUiModule 挂载；只读展示，不改口径。
// 调工具须带子包前缀（watchtower:today_report），返回值可能是 { success, data } 信封或 JSON 文本。
//
// 作者：      @Wujee001
// 创建日期：  2026-12-13
// 版本：      1.0.0
//
// 许可证：MIT License, Copyright (c) 2026 Wujee001
// ============================================================================

'use strict';

/**
 * 面板根组件。
 *
 * 三段：① 今日账（每应用时长 + 已提示次数）② 当前命中/待投递 ③ 日志尾 50 行。
 * 数据取不到就渲染空态，不白屏。
 *
 * @param {object} ctx - ComposeDslContext（ctx.UI / ctx.useState / ctx.callTool）
 * @returns {object} UI 树
 */
function Screen(ctx) {
  throw new Error('TODO: 未实现 —— 结构对齐 mln_discipline/ui/lock_panel/index.ui.js 已验证写法');
}

exports.Screen = Screen;
exports.default = Screen;
