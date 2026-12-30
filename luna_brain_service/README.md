# Luna Brain Service

A model client that keeps durable chat history separate from the context sent on each turn. The model can call MCP tools, and a run can be cancelled without deleting the conversation.

## 用一个测试跟踪一次工具调用

运行 Node.js 22.19 或更高版本。在当前目录执行以下命令。测试使用本地数据和模拟模型，不需要模型账号。

```sh
npm ci --include=dev --ignore-scripts
npm test
node --test dist/agentrun/coordinator.test.js
```

在 [协作测试](src/agentrun/coordinator.test.ts) 中，模型第一次返回工具调用，下一次才给出最终回复。可以沿着下列文件查看一次对话在各层留下的状态。

- [ChatManager](src/chat/manager.ts) 管理对话历史和任务的关联。[测试](src/chat/manager.test.ts) 检查切换模型后是否沿用原会话。
- [Context Compiler](src/agentrun/context-compiler.ts) 按长度预算选择本轮上下文，保留完整记录供后续使用。
- [AgentRunCoordinator](src/agentrun/coordinator.ts) 组织单次执行。[DSH 适配器测试](src/harness/dsh/runtime.test.ts) 覆盖工具事件、模型返回、取消与超时。
- [连接管理](src/connections/manager.ts) 管理模型和 MCP 连接。运行任务时使用连接标识，具体凭证在执行阶段解析。
- [事件处理](src/events/manager.test.ts) 演示重复消息去重、短时间内同类事件的合并和触发条件。

本目录保留服务代码和测试，省略线上联调脚本。运行测试无需启动对外服务。生产部署需要自行配置访问控制、持久化和密钥管理。

[返回项目首页](../README.md)
