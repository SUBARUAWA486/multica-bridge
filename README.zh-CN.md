# Multica Bridge

[English](README.md)

**在 Agent 客户端里工作，在 Multica 上协作。**

一个基于 [Multica](https://github.com/multica-ai/multica) 的非官方本地桥接工具。
使用 **Codex 或 Antigravity** 交流与执行，让 Multica 保存团队共享的任务和进展。
Agent 按轻量约定调用 MCP，未覆盖的操作使用已有登录请求接口；
Bridge 同步选定的输出，不额外调用另一个模型。

```mermaid
flowchart LR
    User[人] <--> Client[Codex 或 Antigravity]
    Client -->|任务操作：MCP 或 API| Multica[Multica：团队任务与进展]
    Client -->|选定的输出| Bridge[本地 Bridge]
    Bridge -->|筛选并同步| Multica
```

## 开始使用

需要 **Node.js 24+**、npm、已登录的 Multica，以及当前客户端支持的本地记录。
下载或克隆仓库后，直接告诉 Agent：

> 阅读 INSTALL.md，为当前客户端安装 Multica Bridge。
> 复用本机 Multica 登录，缺少目标信息时询问我，配置 MCP 并验证，不同步安装对话。

| 客户端 | 接入说明 | 采集方式 |
| --- | --- | --- |
| Codex（默认） | [安装说明](docs/setup.zh-CN.md) | 明确选定的本地记录 |
| Antigravity | [适配说明](docs/antigravity.md) | 官方命令 Hooks 与选定聊天记录 |

**默认仍为 Codex。** Antigravity 需设 `sourceClient: "antigravity"`，安装 Hooks，
并使用独立的私有配置与状态目录。其合成集成测试已通过，真实客户端记录兼容性仍待验证。
Bridge 不需要构建或暴露 HTTP 端口，Multica 单独运行。

升级并重连 MCP 后，若现有 Bridge 后台版本不同，会自动正常重启到同一版本；保留配置与同步状态。

## 日常使用

- **“为这项工作创建 Multica 任务并开始同步。”** 一次确认平台项目、涉及产品标签及任务性质标签。
- **“暂停 Multica 同步。”** 单独发送，等确认暂停后再进行私密讨论。
- **“恢复 Multica 同步。”** 复用原任务和 Chat，不补传暂停内容。
- **“把这个需求作为草稿，先预览。”** 核对预览后再确认创建；不绑定聊天、不启动同步。

一个聊天绑定一个明确选择的任务。原父任务对话内处理子任务，记录仍留在父任务 Chat；
新的独立对话可显式绑定子任务，同步到子任务自己的 Chat，不复制到父任务。创建子任务不改变已有绑定。
平台项目是 Multica 的任务归属；产品标签表示涉及的系统，可多选；代码仓库是 Git 仓库。

常规任务默认 Todo、低优先级、人员负责人。草稿默认 Backlog、低优先级，团队默认值通过 `draftTask` 配置。
草稿方向明确时建议平台项目和产品标签，理由与完整预览一起确认；无法判断的归属可留空，
产品方向不明时用已配置的 other 兜底。具体产品替换 other，保留草稿标识。
Agent 可设进行中或审核中，是否完成由你决定。
描述必须有摘要和备注；草稿 `notes` 显式必填且非空，无补充时写“暂无”。
模型主动补充实质备注前仍需确认。

只同步明确连接的聊天。用户输入显示为“用户消息”，回复仍可能引用原文。
同步和脱敏均为尽力处理，上传内容会到达所配置的服务器。
先用可丢弃任务验证，详细限制见[安全说明](SECURITY.md)和[兼容说明](docs/compatibility.md)。

镜像 profile 只管理平台展示名称、说明和镜像指令，不切换客户端模型或加载技能。
最终回复可额外发布到当前明确绑定的任务评论，父任务或子任务均可；
这是该任务的一次性选择，默认关闭，不复制到父任务或其他子任务。
两端连接后都会要求用各自客户端的原生能力为当前对话加 `M-` 前缀，由调用模型执行；无法修改时明确报告，不影响同步。

## 更多

- [安装入口](INSTALL.md) · [工作原理](docs/architecture.md)
- [中文 Agent 约定](AGENTS.zh-CN.md) · [测试](docs/testing.md) · [参与贡献](CONTRIBUTING.md)
- [MIT](LICENSE)：允许商用，保留版权及许可声明。Multica 和各客户端仍适用自身条款。
  本项目与 OpenAI、Google、Index Labs 无官方关联。
  [第三方署名](NOTICE) · [来源](docs/provenance.md) · [许可核验](docs/compliance.md)

当前为实验性源码版本，暂不发布 npm 包。
