/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

package com.aimate.gateway.web;

import com.aimate.gateway.controller.GatewayController;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.stereotype.Component;
import org.springframework.util.StreamUtils;

import javax.servlet.Filter;
import javax.servlet.FilterChain;
import javax.servlet.ReadListener;
import javax.servlet.ServletException;
import javax.servlet.ServletInputStream;
import javax.servlet.ServletRequest;
import javax.servlet.ServletResponse;
import javax.servlet.http.HttpServletRequest;
import javax.servlet.http.HttpServletRequestWrapper;
import java.io.BufferedReader;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;

/**
 * 仅作用于 POST /v1/chat/completions：预读一次 JSON 请求体，按其中的 stream 字段
 * 改写路由到控制器内两个精确返回类型的内部映射（非流式 JSON / 流式 SSE）。
 * 请求体通过包装器缓存，使下游 @RequestBody 仍可正常读取；不使用 forward，
 * 对 MockMvc 与真实容器行为一致。
 */
@Component
@Order(Ordered.HIGHEST_PRECEDENCE + 20)
public class GatewayRoutingFilter implements Filter {

    private static final String CHAT_PATH = "/v1/chat/completions";
    private static final ObjectMapper MAPPER = new ObjectMapper();

    @Override
    public void doFilter(ServletRequest request, ServletResponse response, FilterChain chain)
            throws IOException, ServletException {
        HttpServletRequest httpRequest = (HttpServletRequest) request;
        if (!"POST".equalsIgnoreCase(httpRequest.getMethod())
                || !CHAT_PATH.equals(httpRequest.getRequestURI())) {
            chain.doFilter(request, response);
            return;
        }

        byte[] body = StreamUtils.copyToByteArray(httpRequest.getInputStream());
        boolean stream = parseStreamFlag(body);
        String target = stream ? GatewayController.STREAM_PATH : GatewayController.NON_STREAM_PATH;
        chain.doFilter(new RoutedRequest(httpRequest, body, target), response);
    }

    private boolean parseStreamFlag(byte[] body) {
        if (body.length == 0) {
            return false;
        }
        try {
            JsonNode node = MAPPER.readTree(body);
            return node.path("stream").asBoolean(false);
        } catch (Exception e) {
            // 非法 JSON 交给控制器解析时统一返回 400
            return false;
        }
    }

    /** 同时改写路由 URI 并缓存请求体的请求包装器。 */
    private static class RoutedRequest extends HttpServletRequestWrapper {
        private final byte[] body;
        private final String routedUri;

        RoutedRequest(HttpServletRequest request, byte[] body, String routedUri) {
            super(request);
            this.body = body;
            this.routedUri = routedUri;
        }

        @Override
        public String getRequestURI() {
            return routedUri;
        }

        @Override
        public StringBuffer getRequestURL() {
            StringBuffer url = new StringBuffer();
            url.append(getScheme()).append("://").append(getServerName());
            if (getServerPort() != 80 && getServerPort() != 443) {
                url.append(':').append(getServerPort());
            }
            return url.append(routedUri);
        }

        @Override
        public String getServletPath() {
            return routedUri;
        }

        @Override
        public ServletInputStream getInputStream() {
            ByteArrayInputStream input = new ByteArrayInputStream(body);
            return new ServletInputStream() {
                @Override
                public boolean isFinished() {
                    return input.available() == 0;
                }

                @Override
                public boolean isReady() {
                    return true;
                }

                @Override
                public void setReadListener(ReadListener readListener) {
                    throw new UnsupportedOperationException();
                }

                @Override
                public int read() {
                    return input.read();
                }
            };
        }

        @Override
        public BufferedReader getReader() {
            return new BufferedReader(new InputStreamReader(
                    new ByteArrayInputStream(body), StandardCharsets.UTF_8));
        }
    }
}
