<!--
  MLN 瞭望塔 · README
  只观测不执法的应用时长监视插件（Operit ToolPkg）。
  作者：@Wujee001  创建日期：2026-12-13  版本：1.2.3  MIT License
-->

# MLN 瞭望塔（mln_watchtower）

Operit 插件。按 dumpsys 事件流算滚动窗口与日累计，命中就报给家机（AI）；**锁不锁、锁多久由家机自己定，本插件不下手**。

## 规则口径

- R1 微信、豆包：不进日总量；45 分钟内前台累计 ≥30 分钟 → 提示
- R2 DeepSeek、抖音：当日前台累计 ≥90 分钟 → 提示
- R3 其它应用：30 分钟内前台累计 ≥15 分钟 → 提示
- R5 计时：前台才算；切走、灭屏、锁屏即停（不看有没有人操作）
- 仍在用闸：最近 15 分钟前台 ≥3 分钟才提示，停手约 12 分钟后静默
- 频控：同应用两次提示间隔 ≥15 分钟，不限每日条数

## 安装

1. 包体 `.toolpkg`（zip，根含 manifest.json / main.js / packages / ui）
2. 落到 `packages/` 目录，或发调试广播 `com.ai.assistance.operit.DEBUG_INSTALL_TOOLPKG`
3. 包管理 → 插件 → 右下「+」

## 目录

```
manifest.json        插件清单
main.js              注册前台钩子与面板
packages/watch.js    6 个工具 + 钩子 + 编排
packages/store.js    当日快照读写（计数与队列）
packages/usage.js    dumpsys 取数、区间聚合、窗口与日累计
packages/rules.js    口径与判定（纯函数）
packages/report.js   文案与投递
packages/logger.js   分级日志（复用 mln_discipline）
ui/panel/            面板
docs/                架构 / 函数清单 / 状态
```

## 边界

- 不锁、不 suspend、不判解锁条件 —— 那属于 `mln_discipline`
- 不常驻、不自建定时 —— QuickJS 无常驻，调度归工作流/宿主
- 不统计系统壳（桌面、设置、Operit、Shizuku、输入法、电话、短信）

## 状态

已实现并在真机装载：取数、区间、三条规则、仍在用闸、冷却、落盘、通知、面板、六个 AI 工具。
时区只走一处（`logger.offsetAsync`：Java 桥优先，失败回退 `date +%z`）。
