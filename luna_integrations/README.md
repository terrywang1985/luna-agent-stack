# Luna Integrations

A connector between an independently hosted Agent and a persistent workspace. A second component provides the optional browser portal.

## 从上一次检查点继续

[连接器](src/luna-cloud-objective.ts) 通过调用方提供的 MCP 接口取得项目目标、任务和上一次执行记录。执行后，结果写回工作区的检查点。是否完成整个目标仍由任务管理方决定。

- [连接器测试](src/luna-cloud-objective.test.ts) 验证外部目标的读取和映射，以及对其他来源目标的处理。
- [Portal 客户端](src/brain-portal/brain-client.ts) 与 Brain 服务通信。[数据存储](src/brain-portal/store.ts) 管理用户与对话的关联。
- [页面测试](src/brain-portal/page.test.ts) 验证同一界面在独立模式和嵌入模式下的行为。

在当前目录使用 Node.js 22.19 或更高版本运行。

```sh
npm ci --include=dev --ignore-scripts
npm test
node --test dist/luna-cloud-objective.test.js
```

测试使用模拟连接，无需配置生产账号。本目录不包含线上容器重建脚本。

[返回项目首页](../README.md)
