# AI-Mate Gateway（ai-mate-core）

无状态、无数据库、无登录依赖的 **OpenAI 兼容模型代理网关**。

它只做一件事：把客户端发来的 OpenAI 风格 `/v1/chat/completions` 请求，按 `model` 名找到配置文件里声明的上游厂商，改写模型名后转发过去，并把响应（含 SSE 流式）原样透传回客户端。所有 provider、模型、密钥都来自单一配置文件，进程本身不保存任何状态，可随意多副本部署、随时重启。

> 客户端有两种用法：直连厂商（不经过本服务），或把本服务当作一个 OpenAI 兼容网关（在 AI Mate 客户端里以 `kind=gateway` 的 provider 接入）。本服务就是后者。

---

## 目录

- [能力与端点](#能力与端点)
- [快速开始](#快速开始)
- [配置项说明](#配置项说明)
- [环境变量](#环境变量)
- [curl 示例](#curl-示例)
- [在 AI Mate 客户端中接入](#在-ai-mate-客户端中接入)
- [构建与测试](#构建与测试)
- [项目结构](#项目结构)

---

## 能力与端点

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `POST` | `/v1/chat/completions` | OpenAI 兼容聊天补全。按 `model` 路由到上游 `{base-url}/chat/completions`；`stream:true` 时 `text/event-stream` 逐块原样透传并及时 flush，非流式返回 JSON。 |
| `GET` | `/v1/models` | 返回配置文件中声明的全部模型，OpenAI `{object:"list", data:[...]}` 格式。 |
| `GET` | `/health` | 存活探针，固定返回 `{"status":"UP"}`，不依赖数据库/Redis。 |

请求体支持 OpenAI 的全部常用字段（`model`、`messages`、`stream`、`tools`、`temperature`、`max_tokens`、视觉多模态 `content` 数组等），除 `model` 会被改写为上游模型名外，其余字段原样转发。

---

## 快速开始

要求 JDK 11+、Maven 3.6+。

```bash
# 1. 打包（内置单元测试，无需任何外部服务）
mvn clean package

# 2. 运行 fat jar
java -jar target/ai-mate-core.jar

# 3. 验证
curl http://localhost:8080/health
# {"status":"UP"}

curl http://localhost:8080/v1/models
```

启动**不连接任何数据库、Redis 或外部组件**；未配置上游密钥时进程照常启动，仅在实际调用对应模型时才会访问厂商接口。

---

## 配置项说明

全部配置集中在 `src/main/resources/application.yml` 的 `aimate.gateway` 下：

```yaml
aimate:
  gateway:
    # 网关自身的访问密钥。留空 = 本机免鉴权；非空时请求必须带 Authorization: Bearer <api-key>
    api-key: ${GATEWAY_API_KEY:}
    # 上游请求整体超时（秒），流式连接同样适用
    timeout-seconds: 300
    upstreams:
      - name: bailian                 # 上游唯一名称，会出现在 /v1/models 的 owned_by 字段
        provider-type: dashscope      # 厂商标签，仅作展示，不参与路由
        base-url: https://dashscope.aliyuncs.com/compatible-mode/v1
        api-key: ${DASHSCOPE_API_KEY:}   # 上游密钥，可空（如本地 ollama）
        models:
          - id: qwen-plus             # 对外暴露的 model 名，客户端请求体里的 model
            upstream-model: qwen-plus # 实际发给上游的 model 名（火山方舟通常填 ep-xxxx 接入点 ID）
            supports-vision: false    # 视觉能力标记（仅元数据，不参与转发拦截）
            context-window: 131072
```

要点：

- **路由只看 `model`（即 `id`）**。网关在所有 upstream 的所有 model 中按 `id` 查找，命中后把请求体里的 `model` 改写为 `upstream-model`，再 POST 到 `{base-url}/chat/completions`。
- **上游密钥按 upstream 配置**。转发时注入该 upstream 自己的 `Authorization: Bearer <api-key>`；`api-key` 为空（如 ollama）则不带该头。客户端给网关的密钥不会被透传到上游。
- `base-url` 需填到 OpenAI 兼容的版本前缀（如 `/v1`、`/api/v3`、`/compatible-mode/v1`），网关会在其后拼接 `/chat/completions`。
- 内置四组示例：阿里云百炼（dashscope）、火山方舟（volcengine）、DeepSeek、本地 Ollama，照抄修改即可。
- 模型 `id` 必须全局唯一，启动时会校验，重复或缺少 `base-url` 会快速失败。

### 火山方舟特别说明

火山方舟 OpenAI 兼容入口的 `model` 通常是**推理接入点 ID**（`ep-xxxxxxxxxxxx`），而不是模型名。因此把对外 `id` 起一个好记的名字，`upstream-model` 填控制台里的接入点 ID：

```yaml
- name: volcengine
  provider-type: volcengine
  base-url: https://ark.cn-beijing.volces.com/api/v3
  api-key: ${ARK_API_KEY:}
  models:
    - id: doubao-pro-32k
      upstream-model: ep-2024xxxxxxxxxx-xxxxx
      supports-vision: false
      context-window: 32768
```

---

## 环境变量

| 变量 | 作用 | 默认 |
| --- | --- | --- |
| `GATEWAY_API_KEY` | 网关自身鉴权密钥；空则免鉴权 | 空 |
| `GATEWAY_TIMEOUT_SECONDS` | 上游超时秒数 | `300` |
| `DASHSCOPE_API_KEY` | 阿里云百炼上游密钥 | 空 |
| `ARK_API_KEY` | 火山方舟上游密钥 | 空 |
| `DEEPSEEK_API_KEY` | DeepSeek 上游密钥 | 空 |
| `SERVER_PORT` | 监听端口（Spring Boot 标准变量） | `8080` |

Ollama 本地服务无需密钥；如部署在非默认地址，修改对应 `base-url` 即可。

---

## curl 示例

### 非流式

```bash
curl http://localhost:8080/v1/chat/completions \
  -H "Content-Type: application/json" \
  -d '{
    "model": "qwen-plus",
    "messages": [{"role": "user", "content": "你好"}],
    "stream": false
  }'
```

### 流式（SSE 原样透传）

```bash
curl -N http://localhost:8080/v1/chat/completions \
  -H "Content-Type: application/json" \
  -d '{
    "model": "qwen-plus",
    "messages": [{"role": "user", "content": "写一首短诗"}],
    "stream": true
  }'
```

### 模型列表

```bash
curl http://localhost:8080/v1/models
# {"object":"list","data":[{"id":"qwen-plus","object":"model","created":1704067200,"owned_by":"bailian"}, ...]}
```

### 开启网关鉴权后

```bash
# 启动时指定密钥
GATEWAY_API_KEY=sk-my-gateway java -jar target/ai-mate-core.jar

# 不带密钥 -> 401
curl http://localhost:8080/v1/models
# {"error":{"message":"无效或缺失的 Authorization: Bearer 网关密钥","type":"authentication_error","code":"401"}}

# 带正确密钥 -> 放行
curl -H "Authorization: Bearer sk-my-gateway" http://localhost:8080/v1/models
```

错误响应统一为 OpenAI 风格：`{"error":{"message":"...","type":"api_error","code":"404"}}`，未知模型返回 `404`，上游错误状态码（如 `429`）会原样透传。

---

## 在 AI Mate 客户端中接入

在客户端的 provider（模型供应商）设置里新建一个 **gateway 类型** 的供应商：

- **API Base URL / Base URL**：本服务地址，例如 `http://127.0.0.1:8080/v1`
- **API Key**：
  - 若服务端 `GATEWAY_API_KEY` 留空（免鉴权），客户端可任意填一个占位值（如 `sk-noop`）；
  - 若服务端配置了密钥，则填该密钥。
- **模型名**：填本服务 `application.yml` 中某个 model 的 `id`（如 `qwen-plus`、`deepseek-chat`、`qwen2.5:7b-instruct`）。

之后客户端即把本服务当作一个标准 OpenAI 端点调用，网关负责路由、模型名改写与 SSE 透传，客户端无需感知真实厂商差异。CORS 已全量放开（允许所有来源与 `Authorization` 头），Electron 客户端与浏览器调试均可直接访问。

---

## 构建与测试

```bash
# 单元测试（JUnit5 + MockWebServer，不访问真实厂商/数据库）
mvn clean test

# 只打包
mvn clean package -DskipTests

# 产物
java -jar target/ai-mate-core.jar
```

测试覆盖：非流式转发与模型名改写/字段透传、SSE 逐块字节级透传、`/v1/models`、未知模型 404、上游错误状态码透传、网关密钥的缺失/错误/正确三种鉴权场景与 CORS 预检、无基础设施依赖的 `/health`。

Docker：

```bash
docker build -t ai-mate-gateway .
docker run -p 8080:8080 -e DASHSCOPE_API_KEY=sk-xxx ai-mate-gateway
```

---

## 项目结构

```
src/main/java/com/aimate
├── AimateApplication.java                 # 启动类（无 @MapperScan / 数据源 / Redis）
├── common/controller/HealthController.java
└── gateway
    ├── auth/GatewayAuthInterceptor.java   # 极简 Bearer 密钥校验（常量时间比较），空密钥放行
    ├── config
    │   ├── GatewayProperties.java         # aimate.gateway.* 配置属性绑定
    │   ├── UpstreamRegistry.java          # 启动期展开 model -> 上游路由的只读注册表
    │   ├── WebClientConfig.java           # reactor-netty WebClient（超时/连接池）
    │   └── WebMvcConfig.java              # 全开放 CORS + 鉴权拦截器 + 异步超时
    ├── controller/GatewayController.java  # /v1/chat/completions、/v1/models、OpenAI 错误体
    ├── service
    │   ├── GatewayChatService.java        # 请求解析、model 改写、WebClient 转发、SSE 字节流
    │   └── GatewayException.java
    └── web/GatewayRoutingFilter.java      # 按 body 的 stream 字段分流到流式/非流式内部端点
```

技术栈：Spring Boot 2.7（servlet/MVC 承载 HTTP 服务）+ spring-webflux 的 WebClient（reactor-netty 作为上游 HTTP 客户端），两套栈共存、各司其职。已彻底移除 spring-security、JWT、MyBatis、MySQL、Redis、MinIO 等一切有状态依赖。
