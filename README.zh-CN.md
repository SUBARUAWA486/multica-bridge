# Multica Bridge

[English](README.md)

**在 Codex 里工作，在 Multica 上协作。**

一个基于 [Multica](https://github.com/multica-ai/multica) 的非官方本地小工具。
Codex 承接人的表达与任务执行，Multica 保存团队共享的任务和进展。
Agent 按简短约定管理任务，优先用 MCP，未覆盖的操作通过已有登录调用接口。

```mermaid
flowchart LR
    User[人] <--> Codex[Codex：交流与执行]
    Codex -->|任务操作：MCP 或 API| Multica[Multica：团队任务与进展]
    Codex -->|选定的输出| Bridge[本地 Bridge]
    Bridge -->|筛选并同步| Multica
```

Bridge 负责可靠同步，不再调用另一个模型。需要时连接，私密讨论前暂停，
随后恢复到原任务和 Chat，暂停期间的内容不补传。
一个聊天绑定一个父任务；子任务划分范围，执行记录仍留在父任务 Chat。

## 开始使用

需要 **Node.js 24+**、本地 Codex 记录，以及已登录的 Multica。
下载或克隆本仓库后，可以直接告诉 Agent：

> 阅读 docs/setup.zh-CN.md，帮我在本机安装配置这个 Bridge。
> 检查环境，复用已有 Multica 登录，不要输出凭据。
> 配置 MCP 并验证连接，不要同步这段安装对话。

安装命令、MCP 配置和手工备用路径见[安装说明](docs/setup.zh-CN.md)。
Bridge 不需要构建或部署服务端，Multica 单独运行。

## 在当前聊天使用

- **“为这项工作创建 Multica 任务并开始同步。”** Agent 一次建议平台项目归属、涉及产品标签（可多选）及任务性质标签，
  由你选择后创建任务，再连接当前聊天。
- **“暂停 Multica 同步。”** 单独发送，等确认暂停后，再继续私密讨论。
- **“恢复 Multica 同步。”** 复用原任务和 Chat，不补传暂停内容。

描述必须有摘要和备注，无备注时写“暂无”；默认低优先级、人员负责人。Agent 可以设为进行中或审核中，
是否完成由你决定。已连接的 Codex 对话标题会加上 `M-`。

只同步明确连接的聊天。用户输入显示为“用户消息”，回复仍可能引用你的内容。
上传内容可被所配置的服务器访问；脱敏是尽力处理。建议先用可丢弃任务验证，
详细限制见[安全说明](SECURITY.md)和[兼容说明](docs/compatibility.md)。

平台项目是 Multica 的任务归属；产品标签表示涉及的系统，可多选；代码仓库是 Git 仓库，三者不等同。

## 更多

- [工作原理](docs/architecture.md) · [中文 Agent 约定](AGENTS.zh-CN.md)
- [测试](docs/testing.md) · [参与贡献](CONTRIBUTING.md)
- [MIT](LICENSE)：允许商用，保留版权及许可声明即可。
  Multica、Codex 仍适用各自条款。本项目与 OpenAI、Index Labs 无官方关联。
  [第三方署名](NOTICE) · [来源](docs/provenance.md) · [许可核验](docs/compliance.md)

当前为实验性源码版本，暂不发布 npm 包。

## 草稿任务

尚需调研或澄清的需求使用 `preview_draft_task`，提供稳定的任务 `key`、短标题 `title`、摘要 `summary` 和必填非空备注 `notes`（无补充时显式写“暂无”）。用户上文明确指定指派人时，通过 `get_task_options` 解析成员 ID；否则省略 `assignee_id`，默认自己。完整展示预览，用户确认后，将返回的 `key`、`preview_id` 与 `confirmed: true` 传入 `create_draft_task`。修改需重新预览，重试沿用原 key。创建不绑定聊天、不启动同步或 agent。

配置文件的 `draftTask` 控制默认状态 key、优先级和标签名称：Backlog（待规划）、中优先级、不设标签。团队使用的已有标签名称配置在 `draftTask.labelNames`，不预设团队命名。默认不推断所属平台项目；用户明确指定的字段优先，`label_ids: []` 表示不设置标签。所有平台 ID 均实时解析。缺失标签时返回 `needs_labels` 和全部缺失名称，由模型指出并建议创建，用户同意并创建后重新预览；不自动创建。选项重名或列表不完整会停止预览。创建人由平台当前登录身份产生。常规 `prepare_task` 行为不变。

## Antigravity

任务工具和显式执行记录同步现支持 Antigravity，通过 stdio MCP 和官方命令 Hooks 接入。使用独立配置及状态目录，步骤见 [Antigravity 接入](docs/antigravity.md)。未配置 sourceClient 时仍使用 Codex。

镜像 profile 只配置平台展示名称、说明和镜像指令，不加载技能或切换客户端模型；状态仅报告实际观察到的模型与推理强度。最终回复发布评论是父任务的一次性选择，不逐轮询问。
