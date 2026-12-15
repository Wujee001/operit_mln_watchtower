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

## 1.2.2 — 2026-12-14

复审修补：文档对齐、清冗余、补日志。

- 文档全线对齐现状：README 删掉已废除的「每日 ≤6 条」、补齐仍在用闸；架构文档的待办项改为实际状态、数据流去掉时间线；函数清单修正调用者与 3 分钟门槛
- `screenAwake` 三个条件合并成一个（前两个永远不成立的死条件去掉）
- 轮转 `sizeOf` 在 `Tools.Files.info` 不可用时退回读全文估长度，避免轮转静默失效
- `store` 读快照/取配置目录失败补 debug 留痕，不再空吞异常
- 去掉无人使用的导出（`DEFAULT_PKGS`、`todayText`、`screenAwake`）与 `deliver` 的 `meta` 死参数、`takePending` 的死 catch
- `today_report` 的 `dayStart` 提到循环外；去掉没人消费的 `hitCount` / `lastHitMin`
- 面板命中类型不再硬编码门槛，改由 `list_hits` 回传的 `windowMin` / `limitMin` 拼出
- 各文件头注释版本统一到 1.2.2
- 已知边界保留：事件只取当天日期，00:00 后首个窗口看不到昨天尾巴（已确认接受）

## 1.2.3 — 2026-12-14

事件流改「按时间取」，不再按行数截。

- `EVENT_TAIL=120` 废除：高频时段 120 行只够十几分钟，45/30 分钟窗被系统性低算（补 0 不回填）。实测当日 4644 条事件，120 行覆盖中位数 21.9 分钟，83% 的时刻盖不满 45 分钟
- 改为小时桶取数：`hourKeys` 按 90 分钟（最长窗的两倍）算出「日期+小时」桶，跨 0 点自带前一天桶
- 新增行数兜底 `EVENT_LINE_CAP=2000`，只防异常密集一次吐太多，不再充当时间尺度
- shell 侧按 `rules.EXCLUDED_APPS` 拼 `grep -v` 排掉 13 个黑名单包，名单仍只维护一处；亮灭屏/锁屏事件无 package 字段，不受影响
- `watch.tick`、`today_report` 取数窗口 60 → 90 分钟
- 已知边界（原第 9 条）随本次改动消失：跨 0 点能取到前一天 23 点的桶

补记（同一版未发布时的收尾）：

- `usage_probe` 默认回看 60 → 90 分钟，与 `EVENT_LOOKBACK_MIN` 对齐（此前 watch 层硬写 60、注释也写 60，与 usage 默认不一致）
- `rules` 导出 `LOOSE_WINDOW_MS` / `OTHER_WINDOW_MS`，`watch` 里 4 处 45/30 字面量改为引用常量；删掉零引用的 `ACTIVE_MIN_MS`、`store.baseDir` / `snapshotPath` 导出
- `hourKeys` 样点步数由固定 8 步（只盖 120 分钟）改为按跨度算、上限一天 97 个，回看超过 120 分钟不再断桶
- `watch` 的 hits 上限收成 `HITS_CAP` 常量；`recentEvents()` 空参取默认 90，不再各写一份数字
- 注释与文档对齐现状：`hourKeys` 步进/桶数、探针默认与事件范围、日聚合全收、main/store/usage/panel 的日志与异常描述、参考工程路径；函数清单补「只列主干与对外函数」说明

## 1.2.4 — 2026-12-14

真机装包后发现读快照必败，本版修掉。

- 修 `store.readSnapshot`：宿主 `Tools.Files.read` 返回带 `content` 的对象，原先 `String(read(...))` 得到 `[object Object]`，`JSON.parse` 必抛；改为字符串 / `content` / `output` 三态取文本（与 mln_discipline `pickText` 同口径）
- 真机现象（1.2.3 包）：日志 `读快照失败（当天首轮属正常）：unexpected token: 'object'`；后果是冷却失效（抖音 R2 在 23:28–23:37 连发 5 次）、`take_pending` 永远看到空队列
- 版本号 1.2.3 → 1.2.4：同版本号覆盖包时宿主不重新导入，实测换了文件重启仍是老代码，必须升版本

## 1.2.5 — 2026-12-15

口径收成一条：不再给 DeepSeek / 抖音单开日上限，也不再给微信 / 豆包放宽。

- 判定统一为「任意应用 30 分钟窗口内前台累计 ≥15 分钟 → 提示」，命中 `kind` 由 `R1`/`R2`/`R3` 收成 `W30`
- 废除 R2 日上限 90 分钟（`DAILY_CAP_APPS` / `DAILY_CAP_MS`）与 R1 微信豆包的 45/30（`LOOSE_APPS` / `LOOSE_WINDOW_MS` / `LOOSE_LIMIT_MS`）
- `verdict` 不再按包分流，只留「仍在用闸 + 窗口阈值」两道；`classify` 简化成 `excluded` / `watch`
- 快照与 `today_report` 去掉 `window45` / `window45Min` 字段，面板「今日账」只显示 30 分钟窗
- `rules` 导出改为 `WATCH_WINDOW_MS` / `WATCH_LIMIT_MS`；`usage` 的默认名单改成写死的四个常用包 + 家机本体（仅探针用，tick 仍全收）
- 通知文案去掉 R2 专属分支，统一一句话

补记（同一版未装机时的收尾，2026-12-15）：

- 修 `usage.buildIntervals` 的开区间收尾漏洞：原来只有 `ACTIVITY_PAUSED` / 灭屏 / 锁屏才关区间，别的包 `RESUMED` 不关上一个包，窗口会被 `closeAll(now)` 拉到当前、算成前台（实测 notepad `todayMin=3` 却 `window30Min=30`）。现改为「别的包 RESUMED 即收掉其它包的开区间」，沿用「宁可漏报、不误报」的补 0 口径
- `manifest.json` 描述还写着「45 / 30 分钟窗口」，改为 30 分钟窗 + 窗内 15 分钟
- 面板 `kindText` 死分支（「今日累计 X 分钟」）删除，且不再重复显示门槛（下一行已有）；命中行只标「30 分钟窗」
- `report.buildMessage` 的今日累计不再套「最少 1 分钟」，取不到就写 0
- 全部源文件与文档头注释的创建日期后补「最近更新」日期；`docs/state.md` 补更新时间行