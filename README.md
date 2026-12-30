# Luna Agent Stack

让不同的 AI 助手在同一个项目上接着工作。Luna 把对话、工具执行和工作区分开保存和管理。用户更换模型时可以沿用对话，切换助手时可以授权它读取同一个工作区的文件和任务进度。

**Luna Agent Stack** is a public source snapshot of a pluggable Agent service, a workspace connector, and selected Go packages for cloud workspaces. The local MCP runtime lives in [Luna Unlimited](https://github.com/terrywang1985/luna_unlimited).

[打开 Luna 工作区](https://workspace.3qk7.com/app) · [本地工具与安装说明](https://github.com/terrywang1985/luna_unlimited#readme)

## 一个任务怎样完成

以在已有项目中修改代码并运行测试为例，用户可以从 Luna Brain 发起任务，也可以让其他兼容 MCP 的助手直接连接工作区。

| 组件 | 承担的工作 | 代码入口 |
| --- | --- | --- |
| Luna Brain | 根据用户目标选择工具，读取执行结果，决定是否继续。保存会话和每次任务的状态。 | [TypeScript 和 SQLite](luna_brain_service/) |
| Luna Integrations | 读取上次进度，把外部目标、任务和文档交给 Brain。执行后写回检查点。 | [目标连接器和 Portal](luna_integrations/) |
| Luna Cloud | 根据用户身份选择工作区，唤醒容器，管理运行资源、项目文件和预览。 | [Go 核心包](luna_workspace_cloud/) |
| Luna Unlimited | 在用户授权的目录中读取文件、校验版本、应用补丁并运行测试。 | [独立 MCP 工具仓库](https://github.com/terrywang1985/luna_unlimited) |

```mermaid
flowchart TD
    A["Luna Brain"] -->|MCP| G["Luna Cloud Gateway"]
    B["Other MCP clients"] -->|MCP| G
    A --> C["Luna Integrations"]
    C -->|Goals and checkpoints| G
    G --> W["Workspace runtime"]
    W --> U["Luna Unlimited"]
    U --> F["Project files"]
    G --> T["Task history"]
    G --> P["Browser and preview"]
```

## 从三个工程问题读起

**模型换了，项目还能继续吗？** [会话测试](luna_brain_service/src/chat/manager.test.ts) 演示如何在同一会话里切换模型，区分长期历史和每轮发送给模型的上下文。[目标连接器](luna_integrations/src/luna-cloud-objective.ts) 从工作区读取目标和检查点，执行后只写回进度。一次模型回复不会自动把整个项目标记为完成。

**构建还在跑，内存上限能降低吗？** [资源策略](luna_workspace_cloud/internal/tenant/resource_policy.go) 根据还在运行的任务和冷却时间决定容器内存上限。[策略测试](luna_workspace_cloud/internal/tenant/resource_policy_test.go) 覆盖空闲、活跃、构建和冷却等情况。

**重复通知会让模型运行多次吗？** [事件处理测试](luna_brain_service/src/events/manager.test.ts) 展示如何识别重复投递、合并短时间内的事件，并将记录事件和触发模型分开。

## 本地验证

使用 Node.js 22.19 或更高版本、npm 和 Go 1.25 或更高版本。在仓库根目录分别运行以下命令。首次安装需要访问依赖源。测试无需生产凭证、付费模型调用或云端账号。

```sh
(cd luna_brain_service && npm ci --include=dev --ignore-scripts && npm test)
(cd luna_integrations && npm ci --include=dev --ignore-scripts && npm test)
(cd luna_workspace_cloud && go test ./...)
```

本次发布在 Linux 下验证了 Brain 的 52 个测试、Integrations 的 12 个测试和 Cloud 的 17 个顶层 Go 测试。子测试不重复计数。各模块的 README 还列出了可以单独运行的测试。

## 公开范围

架构图描述整个系统。这里提供三个模块的源码和测试，云端部分聚焦工作区调度、资源管理与项目连续性。托管服务的生产网关、运维脚本、部署配置、账号数据和线上联调脚本不在此仓库中。仅运行这些包无法部署完整托管服务。

此快照供公开阅读和技术交流，未附加新的开源许可证。Luna Unlimited 单独维护，使用其原有的 [Apache-2.0 许可证](https://github.com/terrywang1985/luna_unlimited/blob/main/LICENSE)。
