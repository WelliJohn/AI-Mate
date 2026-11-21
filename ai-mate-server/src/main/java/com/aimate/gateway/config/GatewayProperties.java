/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

package com.aimate.gateway.config;

import lombok.Getter;
import lombok.Setter;
import org.springframework.boot.context.properties.ConfigurationProperties;

import java.util.ArrayList;
import java.util.List;

/**
 * 绑定 application.yml 中 aimate.gateway.* 的纯文件上游配置。
 * 整个网关无状态：所有 provider / model 路由均来自该配置，不查库。
 */
@Getter
@Setter
@ConfigurationProperties(prefix = "aimate.gateway")
public class GatewayProperties {

    /** 非空时请求须带 Authorization: Bearer 该值；为空则免鉴权。 */
    private String apiKey = "";

    /** 上游请求整体超时（秒）。 */
    private int timeoutSeconds = 300;

    private List<Upstream> upstreams = new ArrayList<>();

    @Getter
    @Setter
    public static class Upstream {
        /** 上游唯一名称，仅用于日志与管理展示。 */
        private String name;
        /** 厂商标签（dashscope / volcengine / deepseek / ollama ...），仅作标签不参与路由。 */
        private String providerType;
        /** OpenAI 兼容基础地址，请求会转发到 {base-url}/chat/completions。 */
        private String baseUrl;
        /** 上游密钥，可空（如本地 ollama）。 */
        private String apiKey = "";
        private List<Model> models = new ArrayList<>();
    }

    @Getter
    @Setter
    public static class Model {
        /** 对外暴露的 model 名，客户端请求体里的 model 字段。 */
        private String id;
        /** 实际发给上游的 model 名（如火山方舟的 ep-xxxx）。 */
        private String upstreamModel;
        private boolean supportsVision = false;
        private long contextWindow = 0L;
        /** OpenAI /v1/models 中的 created 时间戳，缺省取构建期固定值。 */
        private long created = 0L;
    }
}
