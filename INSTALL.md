# Install with your agent

在 Codex 或 Antigravity 中打开源码仓库或解压后的安装目录，发送以下请求。

> 阅读 INSTALL.md，安装 Multica Bridge，复用本机 Multica 登录，配置当前客户端 MCP 并验证。
> 缺少目标信息时询问我，不同步安装对话。

安装需要 Node.js 24+、npm 和网络以下载锁定依赖。支持本地 Codex 记录及 Antigravity Hooks；
macOS / Linux 为目标环境，不宣称 Windows 原生兼容。Multica 和客户端需另行安装并登录。

## 给安装 Agent

1. 检查是否已有安装，有则复用配置和 stateDir，避免重复运行时；保存于用户选定的稳定目录，
   不把 MCP 指向临时下载目录。不逐项询问所有选项，仅询问缺失信息和有歧义的目标。
   升级前先按下方步骤暂停同步并停止后台。Git 仓库核对提交，安装包如附带 `INSTALL-MANIFEST.json` 则核对 `sourceCommit`。同版本也可能包含修订。
2. 确认 Node 24+，在本目录运行 `npm ci --omit=dev --ignore-scripts`。
3. 首次安装按客户端复制配置示例（Codex 用 `config.example.json`，Antigravity 用 `docs/examples/antigravity-bridge.json`）到私有目录，不覆盖已有配置。复用现有登录 profile，
   用认证接口核对服务器和平台工作区；不猜 ID，不输出 token，不将 token 复制进 Bridge 配置。
   profilePath、stateDir、客户端数据目录使用绝对路径；stateDir 放在源码目录外并限制权限。
4. Codex 使用 codexHome（含 state_5.sqlite 和 sessions/），sourceClient 默认 codex。
   Antigravity 使用 sourceClient=antigravity 和 antigravityHome，按 docs/antigravity.md 注册
   MCP 与命令 Hook，使用与 Codex 分开的私有配置/stateDir；MCP 和 Hook 指向相同配置。
5. 工具输出默认不上传；邮箱、内网地址过滤默认关闭。应用跟随为可选项：确认是否需要退出
   Multica 后断开通信；开启时验证实际主进程路径。不会安装系统服务或开机自启。
6. `labelHints` 只提示候选，字段定义见[配置说明](docs/setup.zh-CN.md#可选的标签提示)。
   草稿默认 Backlog、低优先级。团队有固定草稿标识和 other 兜底标签时填写 draftTask.labelNames，
   未配置则不预置标签；get_status.draftTask 返回生效默认值。方向明确时模型可建议实际平台项目和产品标签，
   与完整预览一并确认；具体产品替换 other 并保留草稿标识。已有显式配置优先，不因升级覆盖它。
   四段式模板默认支持 BugFix 等常见名称。升级时保留已有 `taskTemplates` 设置，按需[自定义标签](docs/setup.zh-CN.md#可选的任务模板)。
   缺少标签不自动创建，先征得同意。无需为安装创建草稿或其他平台任务。
7. 注册 stdio MCP 服务，保留其他服务。Node、源码和配置必须是固定绝对路径。
   Codex 示例（用户级 ~/.codex/config.toml；按客户端支持的方式配置）：

```toml
[mcp_servers.multica_bridge]
command = "/absolute/path/to/node"
args = ["--disable-warning=ExperimentalWarning", "/absolute/path/to/multica-bridge/src/mcp.mjs"]

[mcp_servers.multica_bridge.env]
MULTICA_BRIDGE_CONFIG = "/absolute/path/to/private/bridge.json"
```

8. 重新连接 MCP，必要时提醒用户重启客户端。读取 get_workflow，get_status 核对目标，
   get_task_options 验证认证接口，start_bridge 后核对健康与注册状态。
   工具发现或本地状态不等于服务器连接成功；应用跟随开启时先打开 Multica 再验证。
9. 不绑定本安装对话。真实同步测试只在用户同意后用独立的可丢弃聊天/任务进行，
   连接、暂停均等待 confirmed；用 get_sync_status(verify_remote=true) 核对服务端保存。
   未测试则明确说明，不冒充端到端验证通过。Antigravity 原生记录兼容性尚需真实客户端验证。
10. 返回版本、安装路径、目标、MCP 和后台状态、验证结果及剩余事项，不输出凭据。
    未覆盖的 Multica 操作用 `get_status.apiAccess` 指向的客户端，按需读取[接口参考](docs/api-reference.md)。无需额外安装 Multica 源码。

## 手工备用路径

```sh
npm start -- start
npm start -- status
npm start -- shutdown
```

分别启动后台、查询状态、请求退出。单独 npm start 只查状态。
配置不在源码目录时设置 MULTICA_BRIDGE_CONFIG。MCP 由客户端启动；Bridge 后台由启动工具
或同步控制按需启动。打开 Multica 本身不会启动 Bridge；退出 Multica 是否停止通信由应用跟随控制。
同步是尽力镜像，允许少量迟到工具结果漏记；不自动补传暂停记录，采集失败不阻断宿主执行。

升级时逐个暂停活跃同步，等 `confirmed` 后请求 `shutdown` 并等待旧后台退出。
保留配置和 `stateDir`，替换源码、安装依赖、重连 MCP，再用 `start_bridge` 启动并核对状态。
相同版本号的修订也要执行这些步骤。
MCP 启动及调用工具前会检查现有后台；版本不同则正常退出旧后台并启动同版本后台，确认后才继续。
后台未运行时仍按需启动；旧 MCP 发现安装版本变化会要求重连，避免回退后台版本。
自动重启失败会明确报错并保留重启意图；后续工具调用会继续恢复，显式 shutdown 会取消该意图。
暂停会先保存发送屏障，再检查后台版本；未收到 confirmed 前仍不要输出私密内容。
不强制终止进程，也不删除同步状态。卸载只移除本 Bridge MCP 项和源码，默认保留本地状态及全部服务端记录。
日常安装无需开发检查。源码仓库的测试和发布检查见[测试指南](docs/testing.md)，精简安装包可能不含这些文件。
源码与协议来源：https://github.com/SUBARUAWA486/multica-bridge
MIT 允许商用；见 LICENSE、NOTICE、licenses/、THIRD_PARTY_NOTICES.md、SECURITY.md。
