/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

package com.aimate.gateway.auth;

import com.aimate.gateway.config.GatewayProperties;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Component;
import org.springframework.web.servlet.HandlerInterceptor;

import javax.servlet.http.HttpServletRequest;
import javax.servlet.http.HttpServletResponse;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;

/**
 * 极简网关鉴权：仅当 aimate.gateway.api-key 非空时校验
 * Authorization: Bearer &lt;key&gt;；为空则全部放行（本机免鉴权模式）。
 * 比较使用 SHA-256 摘要的常量时间比对，避免明文长度与时序泄露。
 */
@Component
public class GatewayAuthInterceptor implements HandlerInterceptor {

    private static final String BEARER_PREFIX = "Bearer ";
    private static final ObjectMapper MAPPER = new ObjectMapper();

    private final byte[] expectedHash;

    public GatewayAuthInterceptor(GatewayProperties properties) {
        String key = properties.getApiKey();
        this.expectedHash = (key == null || key.isBlank()) ? null : sha256(key);
    }

    @Override
    public boolean preHandle(HttpServletRequest request, HttpServletResponse response, Object handler)
            throws Exception {
        // CORS 预检直接放行
        if ("OPTIONS".equalsIgnoreCase(request.getMethod())) {
            return true;
        }
        if (expectedHash == null) {
            return true;
        }
        String authorization = request.getHeader(HttpHeaders.AUTHORIZATION);
        if (authorization != null && authorization.startsWith(BEARER_PREFIX)) {
            String presented = authorization.substring(BEARER_PREFIX.length()).trim();
            if (!presented.isEmpty() && MessageDigest.isEqual(expectedHash, sha256(presented))) {
                return true;
            }
        }
        writeUnauthorized(response);
        return false;
    }

    private void writeUnauthorized(HttpServletResponse response) throws Exception {
        response.setStatus(HttpServletResponse.SC_UNAUTHORIZED);
        response.setContentType(MediaType.APPLICATION_JSON_VALUE);
        response.setCharacterEncoding(StandardCharsets.UTF_8.name());
        ObjectNode inner = MAPPER.createObjectNode();
        inner.put("message", "无效或缺失的 Authorization: Bearer 网关密钥");
        inner.put("type", "authentication_error");
        inner.put("code", "401");
        ObjectNode body = MAPPER.createObjectNode();
        body.set("error", inner);
        response.getWriter().write(MAPPER.writeValueAsString(body));
    }

    private static byte[] sha256(String value) {
        try {
            return MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8));
        } catch (Exception e) {
            throw new IllegalStateException("SHA-256 不可用", e);
        }
    }
}
