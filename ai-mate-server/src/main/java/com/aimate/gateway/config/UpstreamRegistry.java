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
import org.springframework.stereotype.Component;
import org.springframework.util.StringUtils;

import javax.annotation.PostConstruct;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * 启动期把 {@link GatewayProperties} 展开为 model 名 -> 路由 的不可变注册表，
 * 供转发与 /v1/models 查询使用。运行期只读，天然无状态、可多副本部署。
 */
@Component
public class UpstreamRegistry {

    /** 配置未声明 created 时使用的固定时间戳（2024-01-01T00:00:00Z）。 */
    public static final long DEFAULT_CREATED = 1_704_067_200L;

    private final GatewayProperties properties;
    private final Map<String, ModelRoute> routes = new LinkedHashMap<>();

    public UpstreamRegistry(GatewayProperties properties) {
        this.properties = properties;
    }

    @PostConstruct
    public void init() {
        for (GatewayProperties.Upstream upstream : properties.getUpstreams()) {
            if (!StringUtils.hasText(upstream.getBaseUrl())) {
                throw new IllegalStateException("aimate.gateway.upstreams[" + upstream.getName()
                        + "].base-url 不能为空");
            }
            for (GatewayProperties.Model model : upstream.getModels()) {
                if (!StringUtils.hasText(model.getId())) {
                    throw new IllegalStateException("上游 " + upstream.getName() + " 存在未配置 id 的模型");
                }
                if (routes.containsKey(model.getId())) {
                    throw new IllegalStateException("模型 id 重复: " + model.getId());
                }
                routes.put(model.getId(), new ModelRoute(upstream, model));
            }
        }
    }

    /** 按对外 model 名解析路由，未知模型返回 null，由调用方转 404。 */
    public ModelRoute findRoute(String modelId) {
        return modelId == null ? null : routes.get(modelId);
    }

    public List<ModelRoute> allRoutes() {
        return new ArrayList<>(routes.values());
    }

    /** 单个对外模型的完整路由：所属上游 + 模型声明。 */
    @Getter
    public static class ModelRoute {
        private final GatewayProperties.Upstream upstream;
        private final GatewayProperties.Model model;

        ModelRoute(GatewayProperties.Upstream upstream, GatewayProperties.Model model) {
            this.upstream = upstream;
            this.model = model;
        }

        public String getUpstreamModel() {
            return StringUtils.hasText(model.getUpstreamModel())
                    ? model.getUpstreamModel() : model.getId();
        }

        public long getCreated() {
            return model.getCreated() > 0 ? model.getCreated() : DEFAULT_CREATED;
        }
    }
}
