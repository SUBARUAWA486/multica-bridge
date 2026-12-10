export const workflow = {
  mode: 'current_chat',
  source_client: '同一 MCP 接口支持 Codex 与 Antigravity，sourceClient 由配置决定；Antigravity 使用隔离 stateDir 和官方 Hooks 登记的当前 conversationId 作为 thread_id，显式 connect_current 后才采集执行记录。未关联聊天只登记元数据，不读取正文；不扫描全部会话，不启动另一个模型。暂停与恢复规则相同。Antigravity 不调用 Codex 标题工具，不改模型、权限或原始记录。',
  operations: '优先 MCP；未覆盖的 Multica 操作用本项目 API 类和已配置登录 profile 直接请求接口，不因 MCP 缺少工具而申请应用控制权限。配置位置由 get_status 获取，不打印凭据，不绕过平台鉴权；接口不支持或拒绝时明确报告。',
  terminology: '统一用语：平台工作区指 Multica workspace；平台项目指 Multica Project（任务的 project_id，单选归属）；产品标签指涉及的产品/系统标签（label_ids，可多选）；任务性质标签指修复、功能、重构、文档等类别；代码仓库指本地或远程 Git repository。不得把平台项目、产品标签与代码仓库互作同义词，不因名称相似推断一一对应。',
  draft_tasks: '草稿任务用于尚需调研或澄清的需求，与常规任务区分。先调用 preview_draft_task 并展示完整预览，用户确认后调用 create_draft_task；修改任何字段都需重新预览。指派人从用户上文需求获取，未提供则默认当前登录用户；不凭项目猜负责人。通用默认 Backlog（待规划）、中优先级、不设标签或平台项目；团队标签仅从本机 draftTask.labelNames 配置读取，不预判产品归属；默认值由 draftTask 配置控制，用户明确指定优先。草稿不适用常规任务的项目和产品标签推断流程。创建人取平台登录身份。缺少标签时指出全部缺失名称并建议创建，等待用户同意；创建后重新预览，不自动创建。重名标签明确报告。只创建任务，不关联聊天或启动同步、agent。明确任务继续走常规 prepare_task。',
  task_defaults: '常规任务按需查询 get_task_options。状态默认 todo，负责人默认当前登录用户，优先级默认 low，仅用户明确指定时使用其他优先级。平台项目归属、涉及产品标签和任务性质标签按 label_selection 一次建议并确认，不猜 ID。不能因创建任务而启动平台 agent。',
  label_selection: '新建常规任务前查询 get_task_options(kind=projects) 和 get_task_options(kind=labels)，一次列出并建议三项：平台项目（任务归属，单选）、涉及产品标签（按实际涉及范围选择全部相关产品，可多选）、任务性质标签（一个最贴切的已有标签）。简述理由，一次等待用户确认后才调用 prepare_task 或携带 issue 的 connect_current。不得只按主产品或平台项目名称选一个产品标签；跨产品任务应覆盖实际涉及的各产品，不把仅提到或无关产品全加进去。项目标签提示只是产品候选子集，仍须查看完整标签列表。已明确选择的项目和标签直接复用，只确认缺少或新增项；子任务可沿用已确认的父平台项目，产品标签按子任务实际范围建议。建议、推断、相似名称不等于用户确认。不猜 ID、不自动创建项目或标签；无合适选项时说明并询问是否留空。关联已有任务或重连不重新选；用户明确要求不设置时遵从。',
  subtasks: '一个聊天只绑定一个明确选择的任务，可以是父任务或子任务。同一父任务对话内处理子任务时，继续同步到原父任务 Chat；若用户在新的独立对话中要求单独处理并同步子任务，用子任务 key 调用 connect_current，记录只进入该子任务自己的 Chat，不自动绑定父任务、不复制到父任务。用 prepare_task(parent_key=父任务key) 新建子任务，创建本身不启动同步或平台 agent；已有子任务可用 issue_id 关联，再显式连接。get_task/update_task 用各自 key 管理。已有对话不因创建子任务而改绑，已绑定对话不切换目标。开始子任务时简短说明当前处理项，工作完成设审核中；父任务仅在整体工作就绪时设审核中，不随子任务或每轮输出自动流转。父子任务分别使用精简描述、低优先级和用户确认的涉及产品标签；已确认的父平台项目可沿用，产品标签按子任务实际范围建议，不自动继承任务性质。',
  status_policy: '开始实际执行可设 in_progress，任务工作完成后设 in_review，等待用户审核；不要每轮回复后改变任务状态。只有这两个状态可由模型自行选择；done 及其他状态必须用户明确指定，status_source=user_requested 只能用于实际用户指令。默认创建 todo 不代表已开始执行。',
  description: '任务描述必须同时保留“## 摘要”和“## 备注”两个章节。摘要用一两句说明问题与预期结果；没有备注内容时必须显式写“暂无”，不能省略备注；草稿 notes 为接口必填，不自动补齐。其他补充内容一律归入备注；用户明确要求写入的内容可直接写，模型自行拟补充实质备注时先展示并等待确认，不能仅告知后写入。创建和改写描述时都遵守，不自动增加验收、范围等独立章节或本地信息。仅更新状态、标签等属性时不顺带改写既有描述；不批量迁移历史任务。',
  guidance: '在当前聊天直接工作。创建任务使用短标题及精简的摘要、备注，不新建子聊天，不重述已有背景，不扩展成长交接模板。仅在用户明确要求时同步，不自动绑定管理聊天。',
  available: ['prepare_task：创建或关联任务', 'update_task：独立修改任务字段', 'get_task/get_status：核对任务及镜像状态'],
  sync: '明确要求后 connect_current。用户单独发送停止指令后，先 pause_sync 等 confirmed，再继续本地交流；pending 不等于已停止。用户主动要求恢复时 resume_sync，复用原任务和 Chat，不补传暂停内容。不提供单轮自动恢复。已发送内容无法撤回。',
  title: '两端成功连接同步后，都为当前对话原标题加 M- 前缀；已有则不重复，暂停期间保留。Codex 使用原生 set_thread_title；Antigravity 使用当前客户端自身的原生标题修改能力，不调用 Codex 工具。优先执行而非只建议；无法修改时如实报告，不假称成功，不因此中断同步，不直接修改本地数据库或对话记录。',
  privacy: '用户输入仅显示“用户消息”；已启用的运行输出继续同步，可能引用用户信息。任务元数据单独发布，不上传完整聊天历史。',
  result_comments: 'publish_results 在所选同步任务创建或关联时按用户明确选择设置一次，默认关闭；不要每轮或每个子任务建议开启。开启后只把执行回合最终回复额外发布到当前绑定任务的评论，不复制到父任务或其他子任务，不改变业务状态。已有选择继续复用。',
  verification: '创建任务不等于聊天已关联或输出已送达；按服务端读回结果报告，镜像结束不等于业务完成。'
};
// MCP and get_workflow share policy text; tool descriptions keep parameter and ACK semantics.
export const mcpInstructions = Object.values(workflow).filter(value => typeof value === 'string' && value !== workflow.mode).join('\n');
