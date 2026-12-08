/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import { describe, expect, it } from 'vitest'
import { buildSilenceWav, chunkWav, decodeWavMono16, encodeWavMono16, resamplePcm16, wavInfo } from '../src/main/asr/audio'

describe('ASR 音频工具', () => {
  it('WAV 编解码保持采样率与时长', () => {
    const samples = new Int16Array(16000).fill(1000)
    const wav = encodeWavMono16(samples, 16000)
    expect(wav.subarray(0, 4).toString('ascii')).toBe('RIFF')
    const decoded = decodeWavMono16(wav)
    expect(decoded.sampleRate).toBe(16000)
    expect(decoded.samples.length).toBe(16000)
    expect(decoded.durationSeconds).toBeCloseTo(1, 5)
  })

  it('线性插值重采样到 8kHz 后长度约减半且可还原时长', () => {
    const input = new Int16Array(16000)
    for (let index = 0; index < input.length; index += 1) input[index] = Math.round(Math.sin(index / 8) * 10000)
    const output = resamplePcm16(input, 16000, 8000)
    expect(output.length).toBe(8000)
    const back = resamplePcm16(output, 8000, 16000)
    expect(Math.abs(back[100] - input[100])).toBeLessThan(1500)
  })

  it('静音 WAV 可用于连接测试且时长正确', () => {
    const wav = buildSilenceWav(1.2, 16000)
    const info = wavInfo(wav)
    expect(info.sampleRate).toBe(16000)
    expect(info.channels).toBe(1)
    expect(info.durationSeconds).toBeCloseTo(1.2, 2)
  })

  it('超过切段阈值的 WAV 被切成多段并保留时间偏移', () => {
    const wav = buildSilenceWav(2.5, 16000)
    const chunks = chunkWav(wav, 1, 16000)
    expect(chunks.length).toBe(3)
    expect(chunks[0].offsetSeconds).toBe(0)
    expect(chunks[1].offsetSeconds).toBeCloseTo(1, 5)
    expect(chunks[2].durationSeconds).toBeCloseTo(0.5, 2)
  })

  it('非 WAV 数据抛出可读错误', () => {
    expect(() => decodeWavMono16(Buffer.from('not-a-wav-file-content'))).toThrow(/WAV/)
  })
})
