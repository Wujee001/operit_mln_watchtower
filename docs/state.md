# 项目状态

## 身份与归属
我: Wujee001（@Wujee001） | 角色: 主导开发
可动: D:\desk_item\python_try\operit_mln_watchtower 全工程
不可动: D:\desk_item\python_try\mln_discipline（只读参考；logger.js 已复制一份，原文件未动）
合作者: 无（单人项目）

## 进度
阶段: 取数层已落地（usage），其余占位
已授权实现: packages/usage.js（sampleFromDumpsys / recentEvents / screenAwake / usage_probe）+ watch.js 的 usage_probe 工具入口
当前函数: 下一步从 packages/rules.js 起（classify / verdict / shouldRate）

## 实测结论（2026-12-13，HUAWEI BLK-AL80 / Android 12）
权限: GET_USAGE_STATS 已 allow
日累计: In-memory daily stats 段 totalTimeUsed，与「健康使用手机」同源（微信 2:21:51、抖音 3:00:34 对得上）
窗口: ACTIVITY_RESUMED/PAUSED + SCREEN_* 事件流，秒级
体积: 全量 13,494 行/3.0MB；日聚合 5 包 8.5KB；事件 tail 120 行 23.5KB
R6: 已取消（注入侧关掉「应用使用时长/当前屏幕应用」）

## 约定
头注释作者: @Wujee001
日志: packages/logger.js（复用 mln_discipline，仅改日志名与配置目录 id） | 日志文件 <配置目录>/logs/mln_watchtower.log
环境: 无构建链，Operit 1.12.2 / api_version 1.0.1
禁止: push（绝对，含口头授权）/ 改 mln_discipline / 未授权写实现 / 硬编码密钥

## 口径（2026-12-13 定）
R1 微信(com.tencent.mm)、豆包(com.larus.nova)：45 分钟窗口 ≥30 分钟 → 提示，不进日总量
R2 DeepSeek(com.deepseek.chat)、抖音(com.ss.android.ugc.aweme)：当日 ≥90 分钟 → 提示
R3 其它应用：30 分钟窗口 ≥15 分钟 → 提示
R4 锁：插件不参与，家机调 discipline:lock_app
R5 计时：awake 且前台才算
频控：同应用 ≥15 分钟、每日 ≤6 条

## 下一步
1) 真机确认钩子事件名（是否含屏幕亮灭）
2) 真机 list_installed_apps 核对硬排除包名，填 rules.EXCLUDED_APPS
3) 逐函数商谈：先 rules.js 三个，再 usage.buildIntervals
