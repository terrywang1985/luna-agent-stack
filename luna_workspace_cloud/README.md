# Luna Cloud Core

Selected Go packages for tenant placement, container lifecycle, memory policy, workspace continuity, and preview routing. The public snapshot contains libraries and tests, without hosted deployment configuration.

## 读代码的顺序

1. [工作区分配](internal/controlplane/workers.go) 描述节点状态和存储池。[运行时路由](internal/runtime/cluster_registry.go) 把工作区标识映射到节点上的实例。
2. [容器管理](internal/tenant/docker_registry.go) 处理工作区的创建、启动和就绪检查。用户项目的保存位置独立于容器生命周期。
3. [资源策略](internal/tenant/resource_policy.go) 记录每个工作区仍在执行的请求，根据任务类型和冷却时间调整内存上限。一个构建结束时，另一个构建可能还在运行。
4. [任务状态](internal/workspace/continuity.go) 定义工作目标和继续执行所需的数据。[项目发现](internal/workspace/project_discovery.go) 与 [文档索引](internal/workspace/auto_index.go) 处理工作区中的文件。
5. [浏览器容器](internal/browser/manager.go) 与工作区容器独立运行。[预览路由测试](internal/preview/preview_test.go) 展示预览地址与应用端口的映射。

## 本地验证

在当前目录使用 Go 1.25 或更高版本。下列单元测试无需 Docker 守护进程、MySQL 实例或真实账号。

```sh
go test ./...
go test -v ./internal/tenant -run TestDesiredResourceTier
```

测试中的开发身份和示例地址只用于本地验证。此处不提供线上网关、生产身份服务、数据库初始化、私有配置或部署程序。

[返回项目首页](../README.md)
