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
import org.junit.jupiter.api.MethodOrderer;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestMethodOrder;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.asyncDispatch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.request;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * 端到端：MockMvc -> 网关控制器/服务 -> MockWebServer 上游，
 * 覆盖非流式改写转发、SSE 透传、/v1/models、未知模型 404、上游错误透传。
 */
@SpringBootTest
@AutoConfigureMockMvc
@TestMethodOrder(MethodOrderer.MethodName.class)
class GatewayIntegrationTest {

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
        // 默认免鉴权模式
        registry.add("aimate.gateway.api-key", () -> "");
        GatewayTestProperties.registerCommonProperties(registry, upstream);
    }

    @Autowired
    private MockMvc mockMvc;

    @BeforeEach
    void reset() throws Exception {
        GatewayTestProperties.RESPONSES.clear();
        // 清空 recorded 请求队列，避免前序用例的请求被 takeRequest 误取
        while (upstream.takeRequest(50, java.util.concurrent.TimeUnit.MILLISECONDS) != null) {
            // drain
        }
    }

    @Test
    void nonStreamRewritesModelAndPassesMessagesAndUpstreamKey() throws Exception {
        GatewayTestProperties.enqueue(new MockResponse()
                .setHeader("Content-Type", "application/json")
                .setBody("{\"id\":\"chatcmpl-up\",\"object\":\"chat.completion\","
                        + "\"choices\":[{\"index\":0,\"message\":{\"role\":\"assistant\","
                        + "\"content\":\"pong\"},\"finish_reason\":\"stop\"}],"
                        + "\"model\":\"upstream-demo\"}"));

        String requestBody = "{\"model\":\"demo-model\",\"temperature\":0.3,\"messages\":["
                + "{\"role\":\"user\",\"content\":\"ping\"}]}";

        mockMvc.perform(post("/v1/chat/completions")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(requestBody))
                .andExpect(status().isOk())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_JSON))
                .andExpect(content().json("{\"id\":\"chatcmpl-up\","
                        + "\"choices\":[{\"message\":{\"content\":\"pong\"}}]}"))
                .andExpect(content().string(org.hamcrest.Matchers.containsString("\"model\":\"upstream-demo\"")));

        RecordedRequest recorded = upstream.takeRequest();
        assertThat(recorded.getMethod()).isEqualTo("POST");
        assertThat(recorded.getPath()).isEqualTo("/v1/chat/completions");
        assertThat(recorded.getHeader("Authorization")).isEqualTo("Bearer upstream-secret");
        String forwardedBody = recorded.getBody().readUtf8();
        assertThat(forwardedBody).contains("\"model\":\"upstream-demo\"");
        assertThat(forwardedBody).contains("\"content\":\"ping\"");
        assertThat(forwardedBody).contains("\"temperature\":0.3");
    }

    @Test
    void streamPassesSseChunksThroughUntouched() throws Exception {
        String chunk1 = "data: {\"id\":\"1\",\"choices\":[{\"delta\":{\"content\":\"hel\"}}]}\n\n";
        String chunk2 = "data: {\"id\":\"2\",\"choices\":[{\"delta\":{\"content\":\"lo\"}}]}\n\n";
        String done = "data: [DONE]\n\n";
        GatewayTestProperties.enqueue(new MockResponse()
                .setHeader("Content-Type", "text/event-stream; charset=utf-8")
                .setBody(chunk1 + chunk2 + done));

        // 仅靠 body 的 stream=true 路由，不要求客户端携带 Accept: text/event-stream
        MvcResult result = mockMvc.perform(post("/v1/chat/completions")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"model\":\"demo-model\",\"stream\":true,\"messages\":["
                                + "{\"role\":\"user\",\"content\":\"hi\"}]}"))
                .andExpect(request().asyncStarted())
                .andReturn();
        // 阻塞等待异步 emitter 完成
        result.getAsyncResult(10_000);

        // 异步完成后做最终分发并断言
        MvcResult dispatched = mockMvc.perform(asyncDispatch(result))
                .andExpect(status().isOk())
                .andExpect(content().contentTypeCompatibleWith(MediaType.TEXT_EVENT_STREAM))
                .andReturn();

        String payload = dispatched.getResponse().getContentAsString();
        assertThat(payload).isEqualTo(chunk1 + chunk2 + done);
        assertThat(payload).contains("\"content\":\"hel\"").contains("\"content\":\"lo\"")
                .contains("data: [DONE]");

        RecordedRequest recorded = upstream.takeRequest();
        assertThat(recorded.getBody().readUtf8()).contains("\"model\":\"upstream-demo\"");
    }

    @Test
    void modelsEndpointListsAllConfiguredModels() throws Exception {
        mockMvc.perform(get("/v1/models"))
                .andExpect(status().isOk())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_JSON))
                .andExpect(content().json("{\"object\":\"list\",\"data\":["
                        + "{\"id\":\"demo-model\",\"object\":\"model\",\"owned_by\":\"mock-upstream\"},"
                        + "{\"id\":\"vision-model\",\"object\":\"model\",\"owned_by\":\"mock-upstream\"},"
                        + "{\"id\":\"qwen2.5:7b-instruct\",\"object\":\"model\","
                        + "\"owned_by\":\"ollama-local\"}]}"));
    }

    @Test
    void unknownModelReturns404WithClearError() throws Exception {
        int before = upstream.getRequestCount();
        mockMvc.perform(post("/v1/chat/completions")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"model\":\"not-there\",\"messages\":[]}"))
                .andExpect(status().isNotFound())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_JSON))
                .andExpect(content().json("{\"error\":{\"type\":\"api_error\",\"code\":\"404\"}}"))
                .andExpect(content().string(org.hamcrest.Matchers.containsString("未知模型: not-there")));

        // 未命中任何上游
        assertThat(upstream.getRequestCount()).isEqualTo(before);
    }

    @Test
    void upstreamErrorStatusIsRelayed() throws Exception {
        GatewayTestProperties.enqueue(new MockResponse()
                .setResponseCode(429)
                .setHeader("Content-Type", "application/json")
                .setBody("{\"error\":{\"message\":\"rate limited\",\"type\":\"rate_limit_error\"}}"));

        mockMvc.perform(post("/v1/chat/completions")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"model\":\"demo-model\",\"messages\":["
                                + "{\"role\":\"user\",\"content\":\"x\"}]}"))
                .andExpect(status().is(429))
                .andExpect(content().string(org.hamcrest.Matchers.containsString("rate limited")));
    }

    @Test
    void healthIsUpWithoutAnyInfrastructure() throws Exception {
        mockMvc.perform(get("/health"))
                .andExpect(status().isOk())
                .andExpect(content().json("{\"status\":\"UP\"}"));
    }
}
