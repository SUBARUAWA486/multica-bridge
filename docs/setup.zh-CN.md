# Codex 本机安装

[English](setup.md)

本页专用于默认客户端 Codex。Antigravity 见[适配说明](antigravity.md)；
通用安装入口为 [INSTALL.md](../INSTALL.md)。

Bridge 与 Codex 运行在同一台机器上，Multica 单独运行。
不需要构建，也不需要向外暴露 Bridge HTTP 端口。

## 1. 准备环境

确认 `node --version` 为 24 或以上。首次安装时执行下列命令。
已在仓库根目录时跳过 `git clone` 和 `cd`。使用外部配置时跳过复制步骤，沿用原文件。

```sh
git clone https://github.com/SUBARUAWA486/multica-bridge.git
cd multica-bridge
npm ci --omit=dev --ignore-scripts
if [ -z "${MULTICA_BRIDGE_CONFIG:-}" ] && [ ! -e config.local.json ]; then
  cp config.example.json config.local.json
fi
```

`config.local.json` 已被 Git 忽略。登录 profile 和运行状态放在仓库外。
如果已有安装，保留原配置和状态，不要另建一套运行时。

## 2. 填写配置

编辑选定的配置文件，用真实部署信息替换占位值。
路径必须为绝对路径；JSON 中不要使用字面量 `~` 或 `$HOME`。

| 必填字段 | 填写内容 |
| --- | --- |
| `serverUrl` | Multica 基础 URL；本地测试外优先 HTTPS |
| `workspaceId` / `workspaceSlug` | 目标 Multica 工作区的 UUID 和 URL slug |
| `profilePath` | 已有 Multica 登录 profile JSON，包含 `token` |
| `codexHome` | 包含 `state_5.sqlite` 和 `sessions/` 的本地 Codex 目录 |
| `stateDir` | 仓库外专用私有状态目录；升级时保留 |

复用已有 Multica 登录。Agent 应先检查已有本机配置，通过已认证接口核对工作区，
只询问缺少的信息或需要选择的目标，不输出 token、不猜工作区 ID、不擅自切换服务器。
找不到登录 profile 或所需 Codex 记录时，明确报告缺少的前提，不能声称安装成功。
不要把 token 复制进 Bridge 配置。

### 可选设置

- `localWorkspaceRoot` 填写需要隐藏的实际项目根目录，或删除该字段以使用用户主目录。
- `draftTask`：草稿默认待规划、低优先级；`labelNames` 可配置草稿标识和 other 产品兜底。生效值见 `get_status.draftTask`。
- `toolPayloads`：是否上传工具参数和结果，默认关闭。
- `projectLabelPrefix`：可选的产品标签前缀提示（沿用现有配置名）。
- `privacy`：可选的邮箱、内网地址过滤，默认关闭。
- `clientPresence`：默认关闭。要退出 Multica 应用后断开通信，需开启并填写
  实际主进程的绝对路径。关闭窗口不等于退出应用；重开后不补传关闭期间的内容。

也可以把配置放在仓库外，通过 `MULTICA_BRIDGE_CONFIG` 指定其绝对路径；
MCP 和 CLI 必须使用相同配置。不设置时固定读取本仓库的 `config.local.json`，
不取决于当前聊天在哪个目录。

### 可选的标签提示

`labelHints` 可包含产品前缀 `productPrefix`、兜底产品名 `fallbackProduct` 和草稿标签名 `draft`。
前缀缺省时沿用 `projectLabelPrefix`，空字符串关闭候选提示。候选字段为
`suggestedProductLabels`，兼容别名为 `suggestedProjectLabels`。
这些提示不改变草稿默认值 `draftTask.labelNames`，不自动选择、创建或排除任何标签。

以下是可选的配置片段。将名称换成工作区已有标签，只需要提示时可以省略 `draftTask`。

```json
{
  "labelHints": {
    "productPrefix": "Product-",
    "fallbackProduct": "Product-Other",
    "draft": "Draft"
  },
  "draftTask": {
    "labelNames": ["Draft", "Product-Other"]
  }
}
```

### 可选的任务模板

默认使用四段式的标签名有 Fix、BugFix、Bug、Hotfix、修复、缺陷修复、Feature、Enhancement、新功能、功能开发。忽略大小写、空白、连字符 `-` 和下划线后匹配完整名称。例如 `Bug Fix`、`bug-fix` 与 `BugFix` 等效，`Product-Fix` 不匹配。任一所选标签匹配时增加背景和方案。

如需自定义，在本机 Bridge 配置中加入以下片段。自定义列表**替换全部默认值**，要保留的默认名称也需列出。

```json
{
  "taskTemplates": {
    "detailedLabels": ["Repair", "New Capability"]
  }
}
```

省略 `taskTemplates.detailedLabels` 使用默认值，设为 `[]` 则所有任务沿用两段式，主动转待审核仍需 Mermaid。配置只影响使用该配置文件的 Bridge 实例，不会改名或迁移已有任务。可通过 `get_status.taskTemplates` 核对生效配置。

## 3. 注册 MCP

在 Codex 客户端的 MCP 配置中添加名为 `multica_bridge` 的 stdio 服务。
替换下列占位路径，Node 可执行文件须为 24 或以上版本：

Codex 默认使用 `~/.codex/config.toml`；项目级 `.codex/config.toml` 仅在受信任项目生效。
希望在其他项目聊天中也能调用时，使用用户级配置。详见 [Codex MCP 官方说明](https://developers.openai.com/codex/mcp)。

```toml
[mcp_servers.multica_bridge]
command = "/absolute/path/to/node"
args = ["--disable-warning=ExperimentalWarning", "/absolute/path/to/multica-bridge/src/mcp.mjs"]

[mcp_servers.multica_bridge.env]
MULTICA_BRIDGE_CONFIG = "/absolute/path/to/multica-bridge/config.local.json"
```

这里只是配置片段，不覆盖其他 MCP 项。Agent 应采用客户端支持的注册方式，
完成后重新连接 MCP，必要时重启 Codex。
不要把 `src/mcp.mjs` 当作后台守护进程启动：客户端负责它的 stdio 连接。
独立的 Bridge daemon 由 `start_bridge` 或同步控制操作启动。

已安装 Codex CLI 时，也可以用以下命令注册同一服务，无需手工编辑 TOML
（已有同名配置时先检查，不要重复覆盖）：

```sh
codex mcp add multica_bridge \
  --env MULTICA_BRIDGE_CONFIG=/absolute/path/to/multica-bridge/config.local.json \
  -- /absolute/path/to/node --disable-warning=ExperimentalWarning \
  /absolute/path/to/multica-bridge/src/mcp.mjs
```

## 4. 验证连接

验证 API 访问和后台状态无需创建任务。可用 [API 参考](api-reference.md)核对接口。

让 Agent 依次调用 `get_workflow`、`get_status`、`get_task_options(kind=labels)`、
`start_bridge`，再查看 `get_status`：

- 服务器和工作区符合选择，标签接口请求成功。
- daemon 健康信息及时更新，没有相关注册错误。
- 开启应用跟随但 Multica 未打开时，等待状态正常；打开应用后再验证连接。

只有本地 status 或工具发现成功，不代表认证成功，还需要已认证接口请求成功。

仅在用户明确同意测试同步后，用独立的可丢弃聊天和任务验证。明确要求连接，等 `confirmed`，输出一条无敏感
信息的回复，再用 `get_sync_status` 的 `verify_remote=true` 核对服务端记录。
随后暂停、等 `confirmed`、再恢复，确认复用了原 Chat。
服务端读回只证明已保存，不等于客户端页面显示验证。
不要绑定安装对话，也不要上传之前的历史讨论。

## 手工备用路径与升级

在仓库根目录执行，需要时设置相同的 `MULTICA_BRIDGE_CONFIG`：

```sh
node --disable-warning=ExperimentalWarning src/cli.mjs workflow
node --disable-warning=ExperimentalWarning src/cli.mjs status
node --disable-warning=ExperimentalWarning src/cli.mjs start
node --disable-warning=ExperimentalWarning src/cli.mjs shutdown
```

`shutdown` 只是请求 daemon 退出，重启前要确认已经停止；不会停止 Codex 执行。
同步控制可手工执行 `node --disable-warning=ExperimentalWarning src/cli.mjs sync pause.json`，
其中 `pause.json` 为 `{"action":"pause","thread_id":"<当前聊天 UUID>"}`。
恢复使用 `"action":"resume"`；首次连接使用 `"action":"connect"` 并加上已有任务 `"key"`。
暂停请求返回 `pending` 时，用 `operation <request-id>` 继续检查，直到 `confirmed`。

CLI 的参数见 `src/cli.mjs`。例如 `update-task <本地键> <文件>` 接收扁平 JSON
`{"title":"[导航] 修复菜单重叠"}`。MCP 的 `update_task` 则使用
`{"key":"local-example","fields":{"title":"[导航] 修复菜单重叠"}}`。
本地键由 Bridge 保存，不要将平台任务编号直接当作本地键。

`workflow` 无需登录即可读取约定。MCP 未覆盖的 Multica 操作，由 Agent 根据
`get_status.apiAccess` 使用现有 API 类请求，失败时明确报告，
不因缺少工具而申请应用控制权限。

升级时按顺序操作，尤其是版本号相同的修订。自动版本检查无法识别同版本源码变化。

1. 逐个暂停正在同步的聊天，等所有暂停操作返回 `confirmed`。
2. 请求 `shutdown` 并等待后台退出。保留私有配置和 `stateDir`。
3. 更新源码，执行 `npm ci --omit=dev --ignore-scripts`，重新连接 MCP。
4. 启动后台并复查连接。已暂停的聊天仅在用户明确要求后恢复。

记录格式与接口限制见[兼容说明](compatibility.md)，同步敏感工作前请阅读[安全说明](../SECURITY.md)。
