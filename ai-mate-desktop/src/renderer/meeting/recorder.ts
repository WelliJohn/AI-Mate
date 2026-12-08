/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import { encodeWavPcm16, mergePcmChunks } from '../../shared/wav'

export interface MeetingRecordingResult {
  data: Uint8Array
  durationSeconds: number
  fileName: string
}

/** 实时识别产出的一个语音片段（WAV 字节 + 时长），用于边说边显示。 */
export interface LiveChunk {
  wav: Uint8Array
  durationSeconds: number
}

/**
 * 麦克风实时录音：getUserMedia 采集 → AudioContext 重采样为 16kHz 单声道 → PCM 缓冲，
 * 停止时编码为标准 WAV（16-bit PCM），直接满足各 ASR 服务的上传约束。
 * 内置基于能量的 VAD，检测到停顿后把上一段语音回调给界面做实时预览。
 */
export class MeetingRecorder {
  private stream: MediaStream | null = null
  private context: AudioContext | null = null
  private processor: ScriptProcessorNode | null = null
  private source: MediaStreamAudioSourceNode | null = null
  private chunks: Float32Array[] = []
  private sampleRate = 16000
  private startedAt = 0
  private active = false

  private readonly onChunk?: (chunk: LiveChunk) => void
  private pending: Float32Array[] = []
  private silenceFrames = 0
  private speechFrames = 0
  private readonly silenceThreshold = 0.012
  private readonly silenceCutFrames = 3
  private readonly minSpeechFrames = 2
  private readonly maxPendingSeconds = 12

  constructor(options: { onChunk?: (chunk: LiveChunk) => void } = {}) {
    this.onChunk = options.onChunk
  }

  get recording(): boolean {
    return this.active
  }

  async start(): Promise<void> {
    if (this.active) throw new Error('已在录音中')
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('当前环境不支持麦克风采集')
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      video: false,
    })
    this.context = new AudioContext({ sampleRate: 16000 })
    this.sampleRate = this.context.sampleRate
    await this.context.resume()
    this.source = this.context.createMediaStreamSource(this.stream)
    this.processor = this.context.createScriptProcessor(4096, 1, 1)
    this.chunks = []
    this.pending = []
    this.silenceFrames = 0
    this.speechFrames = 0
    this.processor.onaudioprocess = (event) => {
      if (!this.active) return
      const input = new Float32Array(event.inputBuffer.getChannelData(0))
      this.chunks.push(input)
      if (this.onChunk) this.feedVad(input)
    }
    this.source.connect(this.processor)
    const silentGain = this.context.createGain()
    silentGain.gain.value = 0
    this.processor.connect(silentGain)
    silentGain.connect(this.context.destination)
    this.startedAt = Date.now()
    this.active = true
  }

  private feedVad(frame: Float32Array): void {
    let sumSquares = 0
    for (let index = 0; index < frame.length; index += 1) sumSquares += frame[index] * frame[index]
    const rms = Math.sqrt(sumSquares / frame.length)
    const isSilent = rms < this.silenceThreshold

    if (isSilent) {
      if (this.pending.length > 0) this.silenceFrames += 1
    } else {
      this.silenceFrames = 0
      this.speechFrames += 1
      this.pending.push(frame)
    }

    const pendingSeconds = this.pending.length * frame.length / this.sampleRate
    const reachedSilenceCut = this.silenceFrames >= this.silenceCutFrames && this.speechFrames >= this.minSpeechFrames
    const reachedMaxLength = pendingSeconds >= this.maxPendingSeconds
    if (this.pending.length > 0 && (reachedSilenceCut || reachedMaxLength)) this.flushPending()
  }

  private flushPending(): void {
    if (this.pending.length === 0 || !this.onChunk) {
      this.pending = []
      this.silenceFrames = 0
      this.speechFrames = 0
      return
    }
    const samples = mergePcmChunks(this.pending)
    this.pending = []
    this.silenceFrames = 0
    this.speechFrames = 0
    if (samples.length < this.sampleRate / 2) return
    try {
      this.onChunk({ wav: encodeWavPcm16(samples, this.sampleRate), durationSeconds: samples.length / this.sampleRate })
    } catch {
      // 实时片段编码失败不影响主录音。
    }
  }

  elapsedSeconds(): number {
    return this.active ? Math.max(0, Math.floor((Date.now() - this.startedAt) / 1000)) : 0
  }

  async stop(): Promise<MeetingRecordingResult> {
    if (!this.active) throw new Error('当前没有进行中的录音')
    if (this.onChunk) this.flushPending()
    const durationSeconds = Math.max(1, Math.round((Date.now() - this.startedAt) / 1000))
    const samples = mergePcmChunks(this.chunks)
    if (samples.length < this.sampleRate / 2) {
      await this.release()
      throw new Error('录音时间太短，请至少录制 1 秒后再停止')
    }
    const data = encodeWavPcm16(samples, this.sampleRate)
    await this.release()
    const stamp = new Date()
    const pad = (value: number) => String(value).padStart(2, '0')
    const fileName = `meeting-recording-${stamp.getFullYear()}${pad(stamp.getMonth() + 1)}${pad(stamp.getDate())}-${pad(stamp.getHours())}${pad(stamp.getMinutes())}${pad(stamp.getSeconds())}.wav`
    return { data, durationSeconds, fileName }
  }

  async cancel(): Promise<void> {
    await this.release()
  }

  private async release(): Promise<void> {
    this.active = false
    this.chunks = []
    this.pending = []
    if (this.processor) {
      this.processor.onaudioprocess = null
      try { this.processor.disconnect() } catch { /* already disconnected */ }
    }
    if (this.source) {
      try { this.source.disconnect() } catch { /* already disconnected */ }
    }
    if (this.stream) this.stream.getTracks().forEach((track) => track.stop())
    if (this.context && this.context.state !== 'closed') {
      try { await this.context.close() } catch { /* ignore close errors */ }
    }
    this.processor = null
    this.source = null
    this.stream = null
    this.context = null
  }
}
