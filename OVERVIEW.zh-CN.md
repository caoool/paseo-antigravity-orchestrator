# Antigravity Orchestrator

在 Paseo 内置的 Antigravity 会话中分别选择规划模型、执行模型和各自的思考档位。例如，交给 Gemini Carbon High 规划和复核，由 Gemini Neon XHigh 执行。

## 使用方法

打开或重新加载 Antigravity 会话。先选择一个 Orchestrator 模型，再选择 **CLI planner** 和 **CLI executor**，把 **Orchestrator** 从 **Built-in ACP** 切换为 **Custom CLI pair**。选项来自当前账号的模型列表。需要交互确认、附件或斜杠命令时，可切回 **Built-in ACP**。

插件设置页支持主机默认值和工作区覆盖。模型 ID 可通过 `agy models` 查询。会话内的明确选择优先。如果默认组合在当前账号下不可用，会保留内置 ACP。

## 运行条件

需要 Paseo 0.21.5 或更高版本、守护进程可找到的 Node.js 20 或更高版本，以及已登录并支持 Orchestrator 的 Google Antigravity CLI。已验证 Linux 和 agy 1.6.0。其他操作系统尚未验证。已有启动包装器的会话保持原样。无需额外账号管理插件。

## 数据与限制

插件参与主机上交互式 Antigravity 会话的启动，沿用现有登录和工作目录。自定义模式将文本通过标准输入交给本机 CLI，使用原会话 ID 续接，并把工具状态和最终回复传给 Paseo。Google 按账号和 CLI 设置处理请求。模型默认值和工作区 ID 存放在 Paseo 插件设置中。插件没有独立遥测或远程 API 客户端。

自定义模式无法显示交互式审批。需要审批的工具可能被拒绝，即使会话正常结束。Paseo Full Access 在自定义模式中对应底层默认权限。需要编辑工作区时，可在支持的情况下选 Auto。使用 Paseo 注入的工具、交互审批和运行中追加指令时请切回内置 ACP。每个会话同时只运行一个自定义任务。可用模型与实际调度由 Google 决定。
