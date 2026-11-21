# AI Mate 模型网关（可选的自托管后端）

这是一个**无状态、无数据库、无登录**的 OpenAI 兼容模型代理。它是 AI Mate 客户端
「网关模式」的可选后端；不部署它也完全不影响使用——客户端可以直接配置阿里云百炼、
火山方舟、DeepSeek、本地 Ollama 等 OpenAI 兼容端点（直连模式）。

## 它做什么

- `POST /v1/chat/completions`：按 `model` 名路由到配置的上游，改写为真实上游模型名后转发，
  支持 SSE 流式逐块透传。
- `GET /v1/models`：返回配置文件中声明的模型清单。
- `GET /health`：健康检查，不依赖任何外部组件。

上游（baseURL / API Key / 模型别名）全部在 `ai-mate-server/src/main/resources/application.yml`
声明，Key 通过环境变量注入，不落数据库。

## 一键启动（Docker Compose）

```bash
cd deploy/gateway
cp .env.example .env        # 填入至少一个厂商的 API Key；设置 GATEWAY_API_KEY 保护网关
docker compose up -d --build
curl http://127.0.0.1:8080/health      # {"status":"UP"}
curl http://127.0.0.1:8080/v1/models
```

## 不用 Docker，直接运行 jar

```bash
cd ai-mate-server
mvn clean package -DskipTests
DASHSCOPE_API_KEY=sk-xxx GATEWAY_API_KEY=sk-gateway \
  java -jar target/ai-mate-core.jar
```

## 在客户端接入

打开 AI Mate 客户端「设置 → 模型服务 → 自托管网关」，填写：

- 服务地址：`http://<网关主机>:8080/v1`
- API Key：`.env` 里的 `GATEWAY_API_KEY`（未设置则留空）
- 模型名：`application.yml` 中声明的 `id`（如 `qwen-plus`、`deepseek-chat`）

直连模式与网关模式在客户端没有任何代码差异——网关本身就是一个 OpenAI 兼容 provider。

## 配置上游

编辑 `ai-mate-server/src/main/resources/application.yml` 的 `aimate.gateway.upstreams`，
每个上游包含 `name`、`provider-type`、`base-url`、`api-key`（环境变量占位）与 `models`
（对外 `id` + 真实 `upstream-model`）。火山方舟的 `upstream-model` 填推理接入点 ID（`ep-xxxx`）。
修改后重新构建镜像或重启 jar 生效。

## 安全建议

- 暴露到局域网/公网时务必设置 `GATEWAY_API_KEY`，并启用 HTTPS（前置反向代理）。
- 默认 compose 仅绑定 `127.0.0.1`；改绑 `0.0.0.0` 前先确认网络策略。
- 网关只做转发，不持久化任何对话内容或密钥。
