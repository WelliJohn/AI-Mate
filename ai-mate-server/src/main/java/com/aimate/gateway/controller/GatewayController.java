/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

package com.aimate.gateway.controller;

import com.aimate.gateway.config.GatewayProperties;
import com.aimate.gateway.config.UpstreamRegistry;
import com.aimate.gateway.service.GatewayChatService;
import com.aimate.gateway.service.GatewayException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.servlet.mvc.method.annotation.ResponseBodyEmitter;

import java.nio.charset.StandardCharsets;
import java.util.List;

/**
 * OpenAI 兼容端点：
 * <ul>
 *     <li>POST /v1/chat/completions：由 {@link com.aimate.gateway.web.GatewayRoutingFilter}
 *     按请求体 stream 字段分流到下面两个精确返回类型的内部映射，
 *     非流式回传 JSON，SSE 流式原样透传</li>
 *     <li>GET  /v1/models：返回配置文件中声明的全部模型</li>
 * </ul>
 *
 * <p>拆成两个精确返回类型的方法，是因为 MVC 的 ReturnValueHandler 按方法声明类型
 * 选择：只有精确声明 {@link ResponseBodyEmitter} 才能正确启用异步与字节透传。
 */
@RestController
@RequestMapping("/v1")
public class GatewayController {

    public static final String NON_STREAM_PATH = "/v1/__internal/chat/completions/non-stream";
    public static final String STREAM_PATH = "/v1/__internal/chat/completions/stream";

    private static final Logger log = LoggerFactory.getLogger(GatewayController.class);
    private static final ObjectMapper MAPPER = new ObjectMapper();

    private final GatewayChatService chatService;
    private final UpstreamRegistry registry;

    public GatewayController(GatewayChatService chatService, UpstreamRegistry registry) {
        this.chatService = chatService;
        this.registry = registry;
    }

    @PostMapping("/__internal/chat/completions/non-stream")
    public ResponseEntity<String> nonStreamChat(@RequestBody(required = false) String rawBody) {
        GatewayChatService.ParsedRequest parsed = chatService.parse(rawBody);
        String upstreamJson = chatService.forwardNonStream(parsed);
        return ResponseEntity.ok()
                .contentType(MediaType.APPLICATION_JSON)
                .body(upstreamJson);
    }

    @PostMapping("/__internal/chat/completions/stream")
    public ResponseEntity<ResponseBodyEmitter> streamChat(
            @RequestBody(required = false) String rawBody) {
        GatewayChatService.ParsedRequest parsed = chatService.parse(rawBody);
        return ResponseEntity.ok()
                .contentType(MediaType.TEXT_EVENT_STREAM)
                .header("Cache-Control", "no-cache")
                .header("Connection", "keep-alive")
                .body(streamEmitter(parsed));
    }

    /**
     * 原始字节透传 emitter：不做任何 SSE 重格式化，上游的每个数据块原样写出并 flush。
     */
    private ResponseBodyEmitter streamEmitter(GatewayChatService.ParsedRequest parsed) {
        ResponseBodyEmitter emitter = new ResponseBodyEmitter(0L);
        chatService.forwardStream(parsed).subscribe(
                bytes -> {
                    try {
                        emitter.send(bytes, null);
                    } catch (java.io.IOException io) {
                        throw new IllegalStateException("客户端连接中断", io);
                    }
                },
                error -> emitter.completeWithError(translate(error)),
                emitter::complete
        );
        return emitter;
    }

    private Throwable translate(Throwable error) {
        if (error instanceof GatewayException) {
            return error;
        }
        return new GatewayException(502, "上游流式请求失败: " + error.getMessage(), error);
    }

    @GetMapping("/models")
    public ResponseEntity<String> models() {
        ArrayNode data = MAPPER.createArrayNode();
        List<UpstreamRegistry.ModelRoute> routes = registry.allRoutes();
        for (UpstreamRegistry.ModelRoute route : routes) {
            GatewayProperties.Model model = route.getModel();
            ObjectNode item = MAPPER.createObjectNode();
            item.put("id", model.getId());
            item.put("object", "model");
            item.put("created", route.getCreated());
            item.put("owned_by", route.getUpstream().getName());
            data.add(item);
        }
        ObjectNode root = MAPPER.createObjectNode();
        root.put("object", "list");
        root.set("data", data);
        return ResponseEntity.ok()
                .contentType(MediaType.APPLICATION_JSON)
                .body(root.toString());
    }

    @ExceptionHandler(GatewayException.class)
    public ResponseEntity<String> handleGateway(GatewayException e) {
        log.warn("gateway error: {} {}", e.getStatus(), e.getMessage());
        return openAiError(e.getStatus(), e.getMessage());
    }

    /** OpenAI 风格错误响应，UTF-8 JSON，保证状态码与错误体一并到达客户端。 */
    static ResponseEntity<String> openAiError(int status, String message) {
        try {
            ObjectNode inner = MAPPER.createObjectNode();
            inner.put("message", message);
            inner.put("type", "api_error");
            inner.put("code", String.valueOf(status));
            ObjectNode body = MAPPER.createObjectNode();
            body.set("error", inner);
            return ResponseEntity.status(status)
                    .contentType(new MediaType(MediaType.APPLICATION_JSON, StandardCharsets.UTF_8))
                    .body(MAPPER.writeValueAsString(body));
        } catch (Exception e) {
            return ResponseEntity.status(500)
                    .contentType(MediaType.APPLICATION_JSON)
                    .body("{\"error\":{\"message\":\"internal error\"}}");
        }
    }
}
