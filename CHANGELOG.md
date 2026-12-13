# Changelog

## 1.0.0 — 2026-12-13

初始骨架。

- 新建工程：manifest / main.js / packages（watch, store, usage, rules, report, logger）/ ui / docs
- 复用 mln_discipline 的 logger.js，仅改日志文件名与配置目录 id，接口未动
- 规则口径落定：R1 45/30 提示、R2 日上限 90 分钟、R3 30/15 提示、R4 不锁、R5 计时口径
- 全部业务函数为占位（签名 + docstring + TODO），无实现

## 1.1.0 — 2026-12-13

取数层落地（usage.js + usage_probe）。

- `dumpsys usagestats` 实测：日聚合段与「健康使用手机」同源，事件流含 ACTIVITY_*/SCREEN_*/KEYGUARD_*，故不再走 Java 桥 queryEvents
- 日累计：`sampleFromDumpsys` 只截第一个 `In-memory daily stats` 段，按包取 `totalTimeUsed`；5 包约 8.5 KB
- 滚动窗口素材：`recentEvents` 取事件 tail 120 行（实测 82 条 / 17 KB），解析后排序成升序
- 真机修两处：事件时间顺序不保证 → 解析后统一 sort；`user=0`/`user=128` 双段重复 → 命令首加 awk 截断
- 时区：Java 桥优先，失败回退 `date +%z`，结果缓存；`localToEpoch`/`parseEvents` 改为显式收 offset
- 新增只读探针 `usage_probe`（usage.buildDailyCmd 之外的体检口），watch.js 暴露同名工具

## 1.2.0 — 2026-12-13

主链路接通，可装机。

- `main.js` 真正注册：前台钩子 `application_on_foreground` + 面板模块 `mln_watchtower_panel`
- `store` 落地：`state/timeline-<日>.jsonl` 追加、`state/watch-<日>.json` 原子写（临时文件 + 替换），7 天自动清理
- `watch.tick` 全程：取数 → 区间 → 窗口 → 规则 → 冷却 → 入队 → 通知 → 回写；换日首轮顺手清旧文件
- 降频闸：两次 tick 最短 5 分钟，`manual` 不受限
- `report` 落地：命中文案带门槛与时区；`deliver` 走 `Tools.System.sendNotification`，失败只 WARN（队列不丢）
- 三个只读工具真实现：`today_report`、`list_hits`、`read_logs`
- 显示名对照表（微信/豆包/抖音/DeepSeek/小红书/京东等），未收录的回落包名
- 日聚合改为支持 `'*'`（全收），修掉「非默认 5 包拿不到今日时长」的缺陷

## 1.2.1 — 2026-12-13

全审后修补：不再乱响、不再留死码。

- 新增「仍在用闸」：三条规则统一要求近 15 分钟用过 ≥3 分钟才提示，日上限类规则不再从达标响到当天结束
- 落盘补 `label` 与 `recentMs`，`list_hits` 回给面板显示名
- 前台钩子不再写时间线：dumpsys 事件流本身就是原始记录，自建一份只写不读
- 删除时间线相关死码（`appendTimeline`/`readTimeline`/`timelinePath`）与多余导出（`usage.OPERIT_PKG`、`logger.offsetMs`）
- 快照写盘改「先写 .tmp 再 move」，宿主不允许覆盖时退回直接写，不再 delete + move
- 时区收口到 `logger.offsetAsync`，`usage.currentOffset` 只做委托，不再两条链路
- `today_report` 队列遍历改 `forEach`（原按对象键遍历数组）
- 文档同步：架构文档路径/版本/待办状态、函数清单调用关系

