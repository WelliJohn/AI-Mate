/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import { encodeWavPcm16 } from '../../shared/wav'
import type { MeetingAudioPick } from '@shared/types'

function ascii(view: DataView, offset: number, length: number): string {
  let text = ''
  for (let index = 0; index < length; index += 1) text += String.fromCharCode(view.getUint8(offset + index))
  return text
}

/** 判断是否为本项目可直接处理的 16bit PCM WAV；其他 WAV 走浏览器解码后统一转码。 */
function isPcm16Wav(data: Uint8Array): boolean {
  if (data.byteLength < 44) return false
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  if (ascii(view, 0, 4) !== 'RIFF' || ascii(view, 8, 4) !== 'WAVE') return false
  let offset = 12
  while (offset + 8 <= data.byteLength) {
    const id = ascii(view, offset, 4)
    const size = view.getUint32(offset + 4, true)
    if (id === 'fmt ' && size >= 16 && offset + 24 <= data.byteLength) {
      const format = view.getUint16(offset + 8, true)
      const bits = view.getUint16(offset + 22, true)
      return (format === 1 || format === 0xfffe) && bits === 16
    }
    offset += 8 + size + (size % 2)
  }
  return false
}

async function toArrayBuffer(data: Uint8Array): Promise<ArrayBuffer> {
  return data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer
}

/**
 * 上传音频统一归一化为 16kHz 单声道 WAV：
 * - 已经是 16bit PCM WAV 时直接透传，避免大文件重复编解码；
 * - mp3 / m4a / flac / ogg / webm 等先用 WebAudio 解码，再重采样到 16kHz。
 */
export async function normalizeMeetingAudio(pick: MeetingAudioPick): Promise<{ data: Uint8Array; fileName: string; durationSeconds: number }> {
  if (isPcm16Wav(pick.data)) {
    return { data: pick.data, fileName: pick.fileName, durationSeconds: 0 }
  }
  if (typeof AudioContext === 'undefined') throw new Error('当前环境不支持音频解码，请上传 WAV 文件')
  const context = new AudioContext()
  try {
    const decoded = await context.decodeAudioData(await toArrayBuffer(pick.data))
    if (decoded.duration < 1) throw new Error('音频时长不足 1 秒，无法生成会议纪要')
    const sampleRate = 16000
    const frames = Math.max(1, Math.ceil(decoded.duration * sampleRate))
    const offline = new OfflineAudioContext(1, frames, sampleRate)
    const source = offline.createBufferSource()
    source.buffer = decoded
    source.connect(offline.destination)
    source.start()
    const rendered = await offline.startRendering()
    return {
      data: encodeWavPcm16(rendered.getChannelData(0), sampleRate),
      fileName: pick.fileName,
      durationSeconds: rendered.duration,
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    if (message.includes('时长不足')) throw error
    throw new Error(`无法解码该音频文件，请换用 WAV / MP3 / M4A 格式（${message}）`)
  } finally {
    try { await context.close() } catch { /* ignore close errors */ }
  }
}
