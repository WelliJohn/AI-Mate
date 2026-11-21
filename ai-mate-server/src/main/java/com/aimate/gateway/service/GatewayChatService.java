/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

package com.aimate.gateway.service;

import com.aimate.gateway.config.GatewayProperties;
import com.aimate.gateway.config.UpstreamRegistry;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.core.io.buffer.DataBuffer;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Service;
import org.springframework.util.StringUtils;
import org.springframework.web.reactive.function.client.WebClient;
import org.springframework.web.reactive.function.client.WebClientResponseException;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;

import java.nio.charset.StandardCharsets;

/**
 * 无状态 OpenAI 兼容转发：按 model 名找到配置的上游，改写 model 后转发到
 * {base-url}/chat/completions。非流式回传 JSON，流式原样透传 SSE 字节块。
 * 不做鉴权用户、审计落库、计费等任何有状态副作用。
 */
@Service
public class GatewayChatService {

    private static final Logger log = LoggerFactory.getLogger(GatewayChatService.class);
    private static final ObjectMapper MAPPER = new ObjectMapper();

    private final UpstreamRegistry registry;
    private final WebClient webClient;

    public GatewayChatService(UpstreamRegistry registry, WebClient gatewayWebClient) {
        this.registry = registry;
        this.webClient = gatewayWebClient;
    }

    public static class ParsedRequest {
        public String modelName;
        public boolean stream;
        /** 改写 model 为 upstream-model 后的完整请求 JSON。 */
        public String forwardedJson;
    }

    /** 解析并改写请求体；model 缺失 / JSON 非法时抛 400。 */
    public ParsedRequest parse(String rawBody) {
        if (!StringUtils.hasText(rawBody)) {
            throw new GatewayException(400, "请求体不能为空");
        }
        try {
            JsonNode root = MAPPER.readTree(rawBody);
            if (!(root instanceof ObjectNode)) {
                throw new GatewayException(400, "请求体必须是 JSON 对象");
            }
            String modelName = root.path("model").asText("").trim();
            if (modelName.isEmpty()) {
                throw new GatewayException(400, "model 不能为空");
            }
            ParsedRequest parsed = new ParsedRequest();
            parsed.modelName = modelName;
            parsed.stream = root.path("stream").asBoolean(false);

            UpstreamRegistry.ModelRoute route = registry.findRoute(modelName);
            if (route == null) {
                throw new GatewayException(404, "未知模型: " + modelName
                        + "，请在 aimate.gateway.upstreams 中配置该模型");
            }
            ((ObjectNode) root).put("model", route.getUpstreamModel());
            parsed.forwardedJson = MAPPER.writeValueAsString(root);
            return parsed;
        } catch (GatewayException e) {
            throw e;
        } catch (Exception e) {
            throw new GatewayException(400, "请求体解析失败: " + e.getMessage(), e);
        }
    }

    /** 非流式：阻塞拿回上游完整 JSON 并原样返回（响应头里的 content-type 由调用方设置）。 */
    public String forwardNonStream(ParsedRequest parsed) {
        UpstreamRegistry.ModelRoute route = requireRoute(parsed.modelName);
        return buildRequest(route, parsed.forwardedJson)
                .retrieve()
                .bodyToMono(String.class)
                .onErrorMap(WebClientResponseException.class,
                        e -> new GatewayException(e.getRawStatusCode(), upstreamMessage(e), e))
                .onErrorMap(t -> !(t instanceof GatewayException),
                        t -> new GatewayException(502, "上游请求失败: " + t.getMessage(), t))
                .block();
    }

    /**
     * 流式：返回上游 body 的原始字节 Flux，由 controller 逐块写出并 flush，
     * 保证 SSE 原样透传、及时下发。
     */
    public Flux<byte[]> forwardStream(ParsedRequest parsed) {
        UpstreamRegistry.ModelRoute route = requireRoute(parsed.modelName);
        return buildRequest(route, parsed.forwardedJson)
                .retrieve()
                .bodyToFlux(DataBuffer.class)
                .map(buffer -> {
                    byte[] bytes = new byte[buffer.readableByteCount()];
                    buffer.read(bytes);
                    org.springframework.core.io.buffer.DataBufferUtils.release(buffer);
                    return bytes;
                })
                .onErrorMap(WebClientResponseException.class,
                        e -> new GatewayException(e.getRawStatusCode(), upstreamMessage(e), e))
                .onErrorMap(t -> !(t instanceof GatewayException),
                        t -> new GatewayException(502, "上游流式请求失败: " + t.getMessage(), t));
    }

    /** 上游返回错误状态码时尽量透传其 OpenAI 风格错误体文本。 */
    private String upstreamMessage(WebClientResponseException e) {
        String body = e.getResponseBodyAsString(StandardCharsets.UTF_8);
        return StringUtils.hasText(body) ? body
                : "上游返回错误状态码 " + e.getRawStatusCode();
    }

    private UpstreamRegistry.ModelRoute requireRoute(String modelName) {
        UpstreamRegistry.ModelRoute route = registry.findRoute(modelName);
        if (route == null) {
            throw new GatewayException(404, "未知模型: " + modelName);
        }
        return route;
    }

    private WebClient.RequestHeadersSpec<?> buildRequest(UpstreamRegistry.ModelRoute route, String json) {
        GatewayProperties.Upstream upstream = route.getUpstream();
        String url = trimTrailingSlash(upstream.getBaseUrl()) + "/chat/completions";
        WebClient.RequestBodySpec spec = webClient.post()
                .uri(url)
                .header(HttpHeaders.CONTENT_TYPE, MediaType.APPLICATION_JSON_VALUE)
                .header(HttpHeaders.ACCEPT, MediaType.ALL_VALUE);
        if (StringUtils.hasText(upstream.getApiKey())) {
            spec.header(HttpHeaders.AUTHORIZATION, "Bearer " + upstream.getApiKey().trim());
        }
        log.debug("forward model {} -> {} ({})", route.getModel().getId(),
                route.getUpstreamModel(), url);
        WebClient.RequestHeadersSpec<?> headersSpec = spec.body(Mono.just(json), String.class);
        return headersSpec;
    }

    private static String trimTrailingSlash(String url) {
        return url.endsWith("/") ? url.substring(0, url.length() - 1) : url;
    }
}
