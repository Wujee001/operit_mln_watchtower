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

