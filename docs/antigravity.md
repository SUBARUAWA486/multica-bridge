# Antigravity 接入

支持相同的草稿预览、任务创建和显式执行记录同步。使用官方 stdio MCP 与命令 Hooks；不会启动 Antigravity 模型，也不改权限。现有 Codex 配置与同步记录继续保留。

## 配置

1. 复制 [bridge 配置示例](examples/antigravity-bridge.json) 到私有目录，填写 Multica 入口、工作区、现有登录 profile 和本机路径。`sourceClient` 设为 `antigravity`，`stateDir` 必须与 Codex 的 bridge 分开。无需配置 `codexHome`。
2. 将 `antigravityHome` 指向当前产品的数据目录：App 通常为 `~/.gemini/antigravity`，CLI 为 `~/.gemini/antigravity-cli`，IDE 为 `~/.gemini/antigravity-ide`。配置中填写展开后的绝对路径。不同产品分别配置并使用独立 stateDir。
3. 在 Antigravity 的 MCP 管理界面打开原始配置，合并 [MCP 示例](examples/antigravity-mcp.json) 的 `mcpServers.multica-bridge`。填写本机 Node.js 24+、仓库和私有配置文件的绝对路径，保留其他服务器配置。登录凭据不写入 MCP 配置。
4. 将 [Hooks 示例](examples/antigravity-hooks.json) 中的定义合并到当前工作区 `.agents/hooks.json` 或全局 `~/.gemini/config/hooks.json`，替换命令里的绝对路径。保留其他 Hooks；MCP 与 Hooks 必须指向同一 bridge 配置。
5. 重新加载 MCP，并启动新的 Antigravity 会话以触发 `SessionStart`。它会提供当前 `conversationId`，作为当前聊天的 `thread_id`。不会自动关联任务或开始上传。旧会话需先触发已安装的 Hook 再显式提供其当前 ID，不从目录中猜测。

配置格式参考 [Antigravity MCP 文档](https://antigravity.google/docs/mcp/) 与 [Hooks 文档](https://antigravity.google/docs/hooks/)。示例仅含占位路径，不能直接执行。

## 使用

任务格式见[日常使用](../README.zh-CN.md#日常使用)。标签提示和草稿默认值使用[同一套设置](setup.zh-CN.md#可选的标签提示)。
MCP 未覆盖的操作可按需查看[接口参考](api-reference.md)。请始终使用 Antigravity 对应的私有配置。

- “将这个需求作为草稿，先预览”：调用 `preview_draft_task`；缺少标签时指出全部缺失名称并建议创建，等待同意后处理，再重新预览。确认后调用 `create_draft_task`。
- “关联这个任务并开始同步当前聊天”：使用本会话 ID 调用 `connect_current`，等 `confirmed` 后，用当前客户端原生标题能力为原标题加 `M-`，已有不重复，暂停时保留；无法执行时如实报告，不中断同步。平台项目、负责人等任务规则与 Codex 相同。
- “暂停同步”：单独发送，调用 `pause_sync` 并等待 `confirmed` 后再进行私密讨论。
- “恢复同步”：调用 `resume_sync`，继续同一任务与 Chat，不补传暂停期间内容。

## 数据边界与验证范围

未关联会话只登记 ID、路径和工作目录元数据，不读取 transcript 正文；已知子会话的 parent/root 字段会被拒绝。部分 Antigravity 版本不提供 parent/root 标识，因此只应在主聊天显式连接，不为子 agent 配置自动连接。

已关联会话在 Hook 到来时采集可见 `PLANNER_RESPONSE.content`、工具调用及能按 `stepIdx` 关联的结果。忽略 `thinking`、系统内容及不明类型；用户原文不持久化或上传，只用“用户消息”占位。缺少可关联输出时，保留完成/失败标记，不猜测 stdout。工具参数和结果原文仍受 `toolPayloads` 控制；bridge 自身控制调用不会同步。采集随 Hook 触发，回答通常在模型调用结束或 Stop 后送达，不逐 token 推送。

只接受配置数据目录下当前 conversation 的 transcript 路径，支持 compact/full 两种文件名。连接、恢复及 Multica 重新打开时推进原始文件与本地事件文件的读取边界。较早生成、延迟写入的记录不补传；原始时间戳精度较低时，边界附近的记录可能被保守跳过。文件更换或截断会停止采集并报错，需要显式检查与恢复。不要删除历史任务来恢复采集。

同一会话的 Hook 与边界操作共享采集锁；命令 Hook 遇锁冲突最多异步等待 2 秒，失败通过 stderr 报告，但仍返回中性的 Hook 响应，不阻断宿主工具或模型执行。
`Stop` 的 `fullyIdle=false` 表示仍有后台任务，保留回合和工具关联，同一执行回合内可接收延迟结果；下一轮开始后，上一轮迟到的工具结果可能不收录，不跨回合追踪或补传。未提供此字段的旧记录沿用结束行为。

本地事件追加采用持久化提交记录，Hook 进程中断后可补齐未完成的追加。共享上传队列、暂停确认、网络重试和 Chat 复用仍由原 daemon 处理。Multica runtime 使用既有 `codex` 传输兼容类型，展示名称为 Antigravity；这不代表启动 Codex 执行器。

自动测试覆盖合成 Hooks、官方 MCP SDK、独立 daemon 和本机模拟 Multica API，包括预览、标签缺失、确认创建、暂停/恢复与脱敏。尚未在真实 Antigravity 界面执行用户任务或验证 Multica 客户端显示；原始 transcript 没有公开的版本化 schema，升级后应先用可公开的测试任务核对采集结果。

## Design scope

Synchronization is best effort: delayed or missing tool rows are acceptable.
Do not add cross-turn reconstruction, a second execution engine, or automatic
history backfill to repair presentation gaps. Keep confirmed pause boundaries,
creation deduplication, credential handling, and source validation intact.
Capture failures must leave the host's execution and permission policy unchanged.
Team-specific labels are deployment settings, not protocol constants.
