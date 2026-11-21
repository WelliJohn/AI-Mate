/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

package com.aimate.gateway.config;

import io.netty.channel.ChannelOption;
import io.netty.handler.timeout.ReadTimeoutHandler;
import io.netty.handler.timeout.WriteTimeoutHandler;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.client.reactive.ReactorClientHttpConnector;
import org.springframework.web.reactive.function.client.WebClient;
import reactor.netty.http.client.HttpClient;
import reactor.netty.resources.ConnectionProvider;

import java.util.concurrent.TimeUnit;

/**
 * 转发用 WebClient。servlet(MVC) 栈负责承载 HTTP 服务，WebClient 仅作为
 * 基于 reactor-netty 的响应式上游客户端使用，两套栈共存互不影响。
 */
@Configuration
public class WebClientConfig {

    @Bean
    public WebClient gatewayWebClient(GatewayProperties properties) {
        int timeoutSeconds = properties.getTimeoutSeconds() > 0
                ? properties.getTimeoutSeconds() : 300;

        ConnectionProvider provider = ConnectionProvider.builder("aimate-gateway")
                .maxConnections(200)
                .pendingAcquireTimeout(java.time.Duration.ofSeconds(timeoutSeconds))
                .build();

        HttpClient httpClient = HttpClient.create(provider)
                .option(ChannelOption.CONNECT_TIMEOUT_MILLIS,
                        (int) java.time.Duration.ofSeconds(Math.min(30, timeoutSeconds)).toMillis())
                .responseTimeout(java.time.Duration.ofSeconds(timeoutSeconds))
                .doOnConnected(conn -> conn
                        .addHandlerLast(new ReadTimeoutHandler(timeoutSeconds, TimeUnit.SECONDS))
                        .addHandlerLast(new WriteTimeoutHandler(timeoutSeconds, TimeUnit.SECONDS)));

        return WebClient.builder()
                .clientConnector(new ReactorClientHttpConnector(httpClient))
                // 允许大响应体（视觉模型 base64 图片等），默认 256KB 上限太小
                .codecs(configurer -> configurer.defaultCodecs().maxInMemorySize(64 * 1024 * 1024))
                .build();
    }
}
