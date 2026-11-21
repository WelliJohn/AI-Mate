/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

package com.aimate;

import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.boot.context.properties.ConfigurationPropertiesScan;

/**
 * AI-Mate 无状态模型代理网关启动类。
 * 不依赖任何数据库 / Redis / 登录体系，启动后仅暴露 OpenAI 兼容的代理端点。
 */
@ConfigurationPropertiesScan
@SpringBootApplication
public class AimateApplication {

    public static void main(String[] args) {
        SpringApplication.run(AimateApplication.class, args);
        System.out.println("------ AI-Mate gateway started ------");
    }
}
