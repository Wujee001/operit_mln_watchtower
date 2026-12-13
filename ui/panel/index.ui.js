// ============================================================================
// 面板模块
//
// Operit 工具箱面板入口（compose_dsl）：看今日各应用时长、当前命中与待投递、日志尾。
// 路径以插件包根为基准，由 main.js 的 registerToolboxUiModule 挂载；只读展示，不改口径。
// 调工具须带子包前缀（watchtower:today_report），返回值可能是 { success, data } 信封或 JSON 文本。
//
// 作者：      @Wujee001
// 创建日期：  2026-12-13
// 版本：      1.2.2
//
// 许可证：MIT License, Copyright (c) 2026 Wujee001
// ============================================================================

'use strict';

// ---------------------------------------------------------------------------
// 常量
// ---------------------------------------------------------------------------

/** 日志区显示条数。 */
const LOG_LINES = 50;

/**
 * 命中类型的说明：窗口长度和门槛都从工具返回的数据里取，不在面板里另抄一份数字，
 * 免得 rules.js 改了门槛、面板还挂旧文案。
 * @param {object} hit - list_hits 返回的一条
 * @returns {string} 说明文字
 */
function kindText(hit) {
  const h = hit || {};
  if (Number(h.windowMin) > 0) {
    return h.windowMin + ' 分钟窗 ' + h.limitMin + ' 分钟';
  }
  return '今日累计 ' + h.limitMin + ' 分钟';
}

// ---------------------------------------------------------------------------
// 内部工具
// ---------------------------------------------------------------------------

/**
 * 从调色板取色，取不到退回 onSurface，避免 undefined 传进渲染层。
 * @param {object} colors - MaterialTheme.colorScheme
 * @param {string} name - token 名
 * @returns {*} 颜色值
 */
function colorOf(colors, name) {
  const fallback = colors.onSurface;
  const value = colors[name];
  return value === undefined || value === null ? fallback : value;
}

/**
 * 分钟数转可读文本，负数显示「—」。
 * @param {number} value - 分钟
 * @returns {string} 形如「12 分钟」
 */
function minText(value) {
  const n = Number(value);
  if (!isFinite(n) || n < 0) {
    return '—';
  }
  return n + ' 分钟';
}

// ---------------------------------------------------------------------------
// 界面入口
// ---------------------------------------------------------------------------

/**
 * 渲染面板。首屏由根 Column 的 onLoad 触发一次数据加载。
 * 三段：① 今日账 ② 命中与队列 ③ 日志尾；取不到数据渲染空态，不白屏。
 *
 * @param {object} ctx - ComposeDslContext（ctx.UI / ctx.useState / ctx.callTool / ctx.showToast）
 * @returns {object} Compose DSL 节点树
 */
function Screen(ctx) {
  const UI = ctx.UI;
  const colors = ctx.MaterialTheme.colorScheme;

  /** 本插件的子包名。宿主按「子包:工具名」寻址，面板拿到的 packageName 是容器名，只能自己写。 */
  const SUBPACKAGE = 'watchtower';

  /**
   * 拆掉宿主可能加的一层包装：JSON 文本、{ success, data } 信封都还原成普通对象。
   * @param {*} raw - ctx.callTool 的返回值
   * @returns {*} 还原后的值
   */
  function unwrap(raw) {
    let value = raw;
    for (let i = 0; i < 3; i += 1) {
      if (typeof value === 'string') {
        const body = value.trim();
        if (!body || (body.charAt(0) !== '{' && body.charAt(0) !== '[')) {
          return value;
        }
        try {
          value = JSON.parse(body);
        } catch (error) {
          return value;
        }
        continue;
      }
      if (value && typeof value === 'object' && !('ok' in value) && typeof value.data !== 'undefined') {
        value = value.data;
        continue;
      }
      break;
    }
    return value;
  }

  /**
   * 调本插件工具，自动补子包前缀。
   * @param {string} name - 工具名，不带前缀
   * @param {object} [params] - 工具入参
   * @returns {Promise<*>} 拆包后的工具返回值
   */
  async function call(name, params) {
    return unwrap(await ctx.callTool(SUBPACKAGE + ':' + name, params || {}));
  }

  const [apps, setApps] = ctx.useState('apps', []);
  const [hits, setHits] = ctx.useState('hits', []);
  const [pending, setPending] = ctx.useState('pending', 0);
  const [day, setDay] = ctx.useState('day', '');
  const [logs, setLogs] = ctx.useState('logs', []);
  const [showLogs, setShowLogs] = ctx.useState('showLogs', false);
  const [busy, setBusy] = ctx.useState('busy', true);

  /**
   * 拉一次全量数据：今日账 + 命中列表。日志默认不拉。
   * @returns {Promise<void>}
   */
  async function refresh() {
    setBusy(true);
    try {
      const report = await call('today_report', {});
      setApps(report && Array.isArray(report.apps) ? report.apps : []);
      setPending(report && isFinite(report.pending) ? report.pending : 0);
      setDay((report && report.day) || '');
    } catch (error) {
      ctx.showToast('读今日账失败: ' + String(error && error.message ? error.message : error));
    }
    try {
      const list = await call('list_hits', {});
      setHits(list && Array.isArray(list.hits) ? list.hits : []);
    } catch (error) {
      setHits([]);
    }
    setBusy(false);
  }

  /**
   * 只刷日志区。
   * @returns {Promise<void>}
   */
  async function loadLogs() {
    try {
      const result = await call('read_logs', { lines: LOG_LINES });
      setLogs(result && Array.isArray(result.lines) ? result.lines : []);
    } catch (error) {
      setLogs([]);
    }
  }

  // ---- 分区：标题行 -------------------------------------------------------
  const header = UI.Row(
    { fillMaxWidth: true, verticalAlignment: 'centerVertically', paddingBottom: 4 },
    [
      UI.Text({ text: '瞭望塔', fontSize: 20, fontWeight: 'bold' }),
      UI.Text({
        text: '  ' + (day || '今日'),
        fontSize: 13,
        color: colorOf(colors, 'onSurfaceVariant')
      }),
      UI.Box({ weight: 1 }),
      UI.Button({ text: '刷新', enabled: !busy, onClick: () => refresh() })
    ]
  );

  // ---- 分区：今日账 -------------------------------------------------------
  const appRows = apps.length
    ? apps.map((app) =>
        UI.Row(
          { key: 'app_' + app.pkg, fillMaxWidth: true, verticalAlignment: 'centerVertically', paddingVertical: 2 },
          [
            UI.Column({ weight: 1 }, [
              UI.Text({ text: app.label || app.pkg, fontSize: 14 }),
              UI.Text({
                text: app.pkg,
                fontSize: 10,
                color: colorOf(colors, 'onSurfaceVariant')
              })
            ]),
            UI.Text({
              text: minText(app.todayMin),
              fontSize: 13,
              fontFamily: 'monospace',
              color: colorOf(colors, 'onSurface')
            }),
            UI.Text({
              text: '  45 分钟窗口 ' + minText(app.window45Min) + ' / 30 分钟窗口 ' + minText(app.window30Min),
              fontSize: 10,
              color: colorOf(colors, 'onSurfaceVariant')
            })
          ]
        )
      )
    : [
        UI.Text({
          text: '还没有数据，点右上「刷新」或等一轮巡检。',
          fontSize: 13,
          color: colorOf(colors, 'onSurfaceVariant'),
          paddingVertical: 8
        })
      ];

  const ledgerSection = UI.Column({ fillMaxWidth: true, paddingTop: 8 }, [
    UI.Row({ fillMaxWidth: true, verticalAlignment: 'centerVertically' }, [
      UI.Text({ text: '今日账', fontSize: 16, fontWeight: 'bold', weight: 1 }),
      UI.Text({
        text: apps.length + ' 个应用',
        fontSize: 12,
        color: colorOf(colors, 'onSurfaceVariant')
      })
    ]),
    UI.LazyColumn({ height: 260, spacing: 0 }, appRows)
  ]);

  // ---- 分区：命中与队列 ---------------------------------------------------
  const hitRows = hits.length
    ? hits.map((hit, index) =>
        UI.Column(
          { key: 'hit_' + index, fillMaxWidth: true, paddingVertical: 4 },
          [
            UI.Row({ fillMaxWidth: true, verticalAlignment: 'centerVertically' }, [
              UI.Text({ text: hit.label || hit.pkg, fontSize: 13, weight: 1 }),
              UI.Text({
                text: kindText(hit),
                fontSize: 11,
                color: colorOf(colors, 'error')
              })
            ]),
            UI.Text({
              text: '用量 ' + minText(hit.usedMin) + '（门槛 ' + minText(hit.limitMin) + '），'
                + hit.minutesAgo + ' 分钟前',
              fontSize: 10,
              color: colorOf(colors, 'onSurfaceVariant')
            })
          ]
        )
      )
    : [
        UI.Text({
          text: '今天还没命中任何规则。',
          fontSize: 13,
          color: colorOf(colors, 'onSurfaceVariant'),
          paddingVertical: 6
        })
      ];

  const hitSection = UI.Column({ fillMaxWidth: true, paddingTop: 8 }, [
    UI.Row({ fillMaxWidth: true, verticalAlignment: 'centerVertically' }, [
      UI.Text({ text: '今天命中的', fontSize: 16, fontWeight: 'bold', weight: 1 }),
      UI.Text({
        text: '待投递 ' + pending + ' 条',
        fontSize: 12,
        color: colorOf(colors, 'onSurfaceVariant')
      })
    ]),
    UI.LazyColumn({ height: 180, spacing: 0 }, hitRows)
  ]);

  // ---- 分区：日志 ---------------------------------------------------------
  const logSection = UI.Column({ fillMaxWidth: true, paddingTop: 8 }, [
    UI.Row({ fillMaxWidth: true, verticalAlignment: 'centerVertically' }, [
      UI.Text({ text: '日志', fontSize: 16, fontWeight: 'bold', weight: 1 }),
      UI.Button({
        text: showLogs ? '收起' : '展开',
        onClick: async () => {
          const next = !showLogs;
          setShowLogs(next);
          if (next) {
            await loadLogs();
          }
        }
      })
    ]),
    showLogs
      ? UI.Column({ fillMaxWidth: true, paddingTop: 4 }, [
          UI.Text({
            text: logs.length ? logs.join('\n') : '还没有日志。',
            fontSize: 10,
            fontFamily: 'monospace',
            color: colorOf(colors, 'onSurfaceVariant')
          })
        ])
      : UI.Text({
          text: '默认收起，点「展开」看最近 ' + LOG_LINES + ' 行。',
          fontSize: 12,
          color: colorOf(colors, 'onSurfaceVariant')
        })
  ]);

  return UI.Column(
    { fillMaxSize: true, padding: 12, spacing: 4, onLoad: () => refresh() },
    [header, ledgerSection, hitSection, logSection]
  );
}

// ---------------------------------------------------------------------------
// 导出
//
// 宿主渲染前按 default → Screen 的顺序取入口函数，两个都导出，换版本也不会改名找不到。
// ---------------------------------------------------------------------------

exports.Screen = Screen;
exports.default = Screen;
