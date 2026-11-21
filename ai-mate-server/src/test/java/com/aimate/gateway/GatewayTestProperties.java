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
import org.springframework.test.context.DynamicPropertyRegistry;

import java.util.Queue;
import java.util.concurrent.ConcurrentLinkedQueue;

/**
 * 测试上游：静态 MockWebServer（上下文初始化前启动，满足属性绑定时机），
 * 配合每用例独立的 {@link MockWebServer#setDispatcher} 响应队列，
 * 避免 MockWebServer 全局 FIFO 队列在测试方法间串扰。
 */
public final class GatewayTestProperties {

    public static final Queue<MockResponse> RESPONSES = new ConcurrentLinkedQueue<>();

    private GatewayTestProperties() {
    }

    /** 在 @BeforeAll 中启动后调用，让所有入站请求按当前用例 enqueue 的顺序应答。 */
    public static void installDispatcher(MockWebServer server) {
        server.setDispatcher(new okhttp3.mockwebserver.Dispatcher() {
            @Override
            public MockResponse dispatch(RecordedRequest request) {
                MockResponse response = RESPONSES.poll();
                return response != null ? response
                        : new MockResponse().setResponseCode(500)
                        .setBody("{\"error\":{\"message\":\"unexpected request in test\"}}");
            }
        });
    }

    public static void enqueue(MockResponse response) {
        RESPONSES.add(response);
    }

    public static String baseUrl(MockWebServer server) {
        return server.url("/").toString().replaceAll("/$", "");
    }

    public static void registerCommonProperties(DynamicPropertyRegistry registry,
                                                MockWebServer server) {
        registry.add("aimate.gateway.timeout-seconds", () -> 30);
        registry.add("aimate.gateway.upstreams[0].name", () -> "mock-upstream");
        registry.add("aimate.gateway.upstreams[0].provider-type", () -> "dashscope");
        registry.add("aimate.gateway.upstreams[0].base-url", () -> baseUrl(server) + "/v1");
        registry.add("aimate.gateway.upstreams[0].api-key", () -> "upstream-secret");
        registry.add("aimate.gateway.upstreams[0].models[0].id", () -> "demo-model");
        registry.add("aimate.gateway.upstreams[0].models[0].upstream-model",
                () -> "upstream-demo");
        registry.add("aimate.gateway.upstreams[0].models[0].supports-vision", () -> false);
        registry.add("aimate.gateway.upstreams[0].models[0].context-window", () -> 8192);
        registry.add("aimate.gateway.upstreams[0].models[1].id", () -> "vision-model");
        registry.add("aimate.gateway.upstreams[1].name", () -> "ollama-local");
        registry.add("aimate.gateway.upstreams[1].provider-type", () -> "ollama");
        registry.add("aimate.gateway.upstreams[1].base-url", () -> baseUrl(server) + "/ollama/v1");
        registry.add("aimate.gateway.upstreams[1].api-key", () -> "");
        registry.add("aimate.gateway.upstreams[1].models[0].id", () -> "qwen2.5:7b-instruct");
        registry.add("aimate.gateway.upstreams[1].models[0].upstream-model",
                () -> "qwen2.5:7b-instruct");
    }
}
