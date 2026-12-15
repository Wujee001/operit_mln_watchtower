// ============================================================================
// 插件主入口
//
// 只做注册：把前台事件钩子与「瞭望」面板挂到 Operit 上，业务逻辑一律在 packages/ 里。
// 宿主加载本文件后按字符串 "registerToolPkg" 找入口；钩子函数必须是可持久化的模块导出，
// 不能是本地闭包，否则事件回来时找不到函数。
//
// 作者：      @Wujee001
// 创建日期：  2026-12-13（最近更新 2026-12-13）
// 版本：      1.2.5
//
// 许可证：MIT License, Copyright (c) 2026 Wujee001
// ============================================================================

'use strict';

const watch = require('./packages/watch');
const logger = require('./packages/logger');

// ---------------------------------------------------------------------------
// 常量
// ---------------------------------------------------------------------------

/** 前台事件钩子 id。 */
const HOOK_ID = 'mln_watchtower_foreground';

/** 面板模块 id 与入口路径（路径以插件包根为基准）。 */
const PANEL_ID = 'mln_watchtower_panel';
const PANEL_SCREEN = 'ui/panel/index.ui.js';

// ---------------------------------------------------------------------------
// 注册
// ---------------------------------------------------------------------------

/**
 * 宿主加载主脚本后调用的入口：注册前台事件钩子与面板模块。
 *
 * 两处各自 try/catch，一处失败不影响另一处，失败原因进日志。
 * 钩子只触发一轮 tick，不落任何数据；判定与投递都在 watch 里。
 *
 * @param {object} params - 宿主传入的注册参数，本插件不用
 * @returns {{hook: boolean, panel: boolean}} 两处注册是否成功
 */
function registerToolPkg(params) {
  const report = { hook: false, panel: false };

  try {
    ToolPkg.registerAppLifecycleHook({
      id: HOOK_ID,
      event: 'application_on_foreground',
      function: watch.onForeground
    });
    report.hook = true;
    logger.info('已注册前台事件钩子');
  } catch (error) {
    logger.error('注册前台钩子失败：' + (error && error.message ? error.message : error));
  }

  try {
    ToolPkg.registerToolboxUiModule({
      id: PANEL_ID,
      runtime: 'compose_dsl',
      screen: PANEL_SCREEN,
      title: { zh: '瞭望塔', en: 'Watchtower' }
    });
    report.panel = true;
    logger.info('已注册面板模块');
  } catch (error) {
    logger.error('注册面板失败：' + (error && error.message ? error.message : error));
  }

  return report;
}

// ---------------------------------------------------------------------------
// 导出
// ---------------------------------------------------------------------------

exports.registerToolPkg = registerToolPkg;
