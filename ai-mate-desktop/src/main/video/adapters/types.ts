/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import type { VideoProviderProfile } from '../../../shared/video-types'
import type { VideoGenerateInput } from '../../../shared/video-types'

export type VideoProviderState = 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled'

export interface VideoPollResult {
  status: VideoProviderState
  videoUrl?: string
  message?: string
}

export interface VideoAdapter {
  /** 提交异步任务，返回厂商任务 ID。 */
  submit(profile: VideoProviderProfile, apiKey: string, input: VideoGenerateInput, fetcher: typeof fetch): Promise<string>
  /** 查询任务状态；成功时返回可下载的视频地址。 */
  poll(profile: VideoProviderProfile, apiKey: string, taskId: string, fetcher: typeof fetch): Promise<VideoPollResult>
  /** 只验证鉴权与端点，不创建真实生成任务。 */
  probe(profile: VideoProviderProfile, apiKey: string, fetcher: typeof fetch): Promise<void>
}
