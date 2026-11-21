/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

package com.aimate.gateway;

import okhttp3.mockwebserver.MockResponse;
import okhttp3.mockwebserver.MockWebServer;
import okhttp3.mockwebserver.RecordedRequest;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.options;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * 网关密钥鉴权：配置 api-key 时缺失/错误 Bearer 返回 401、正确放行；
 * OPTIONS 预检始终放行。免鉴权模式由 {@link GatewayIntegrationTest} 隐式覆盖。
 */
@SpringBootTest
@AutoConfigureMockMvc
class GatewayAuthTest {

    private static final String GATEWAY_KEY = "gateway-secret-key";
    private static MockWebServer upstream;

    @BeforeAll
    static void startUpstream() throws Exception {
        upstream = new MockWebServer();
        upstream.start();
        GatewayTestProperties.installDispatcher(upstream);
    }

    @AfterAll
    static void stopUpstream() throws Exception {
        upstream.shutdown();
    }

    @DynamicPropertySource
    static void properties(DynamicPropertyRegistry registry) {
        registry.add("aimate.gateway.api-key", () -> GATEWAY_KEY);
        GatewayTestProperties.registerCommonProperties(registry, upstream);
    }

    @Autowired
    private MockMvc mockMvc;

    @BeforeEach
    void reset() {
        GatewayTestProperties.RESPONSES.clear();
    }

    @Test
    void missingBearerIsRejectedWith401() throws Exception {
        int before = upstream.getRequestCount();
        mockMvc.perform(get("/v1/models"))
                .andExpect(status().isUnauthorized())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_JSON))
                .andExpect(content().string(org.hamcrest.Matchers.containsString("authentication_error")));
        assertThat(upstream.getRequestCount()).isEqualTo(before);
    }

    @Test
    void wrongBearerIsRejectedWith401() throws Exception {
        int before = upstream.getRequestCount();
        mockMvc.perform(post("/v1/chat/completions")
                        .header("Authorization", "Bearer wrong-key")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"model\":\"demo-model\",\"messages\":[]}"))
                .andExpect(status().isUnauthorized());
        assertThat(upstream.getRequestCount()).isEqualTo(before);
    }

    @Test
    void correctBearerPassesAndForwardsUpstream() throws Exception {
        GatewayTestProperties.enqueue(new MockResponse()
                .setHeader("Content-Type", "application/json")
                .setBody("{\"id\":\"ok\",\"choices\":[]}"));

        mockMvc.perform(post("/v1/chat/completions")
                        .header("Authorization", "Bearer " + GATEWAY_KEY)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"model\":\"demo-model\",\"messages\":["
                                + "{\"role\":\"user\",\"content\":\"hi\"}]}"))
                .andExpect(status().isOk())
                .andExpect(content().string(org.hamcrest.Matchers.containsString("\"id\":\"ok\"")));

        RecordedRequest recorded = upstream.takeRequest();
        // 转发到上游时使用的是上游自己的 key，而非客户端给网关的 key
        assertThat(recorded.getHeader("Authorization")).isEqualTo("Bearer upstream-secret");
    }

    @Test
    void optionsPreflightIsAlwaysAllowed() throws Exception {
        mockMvc.perform(options("/v1/chat/completions")
                        .header("Origin", "http://localhost:5173")
                        .header("Access-Control-Request-Method", "POST"))
                .andExpect(status().isOk());
    }
}
