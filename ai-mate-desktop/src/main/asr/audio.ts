/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

/** 主进程音频工具：只处理渲染层已经归一化好的 WAV，避免引入 FFmpeg 依赖。 */

export interface DecodedWav {
  sampleRate: number
  samples: Int16Array
  durationSeconds: number
}

interface WavLayout {
  sampleRate: number
  channels: number
  bitsPerSample: number
  dataOffset: number
  dataLength: number
}

function locateWav(buffer: Buffer): WavLayout {
  if (buffer.length < 44) throw new Error('音频数据过短，无法解析 WAV')
  if (buffer.toString('ascii', 0, 4) !== 'RIFF' || buffer.toString('ascii', 8, 12) !== 'WAVE') {
    throw new Error('音频不是标准 WAV；请重新录制或上传后由客户端转换')
  }
  let offset = 12
  let layout: WavLayout | undefined
  while (offset + 8 <= buffer.length) {
    const id = buffer.toString('ascii', offset, offset + 4)
    const size = buffer.readUInt32LE(offset + 4)
    const body = offset + 8
    if (id === 'fmt ' && size >= 16 && body + 16 <= buffer.length) {
      const format = buffer.readUInt16LE(body)
      if (format !== 1 && format !== 0xfffe) throw new Error('仅支持 PCM WAV 音频')
      layout = {
        channels: buffer.readUInt16LE(body + 2),
        sampleRate: buffer.readUInt32LE(body + 4),
        bitsPerSample: buffer.readUInt16LE(body + 14),
        dataOffset: 0,
        dataLength: 0,
      }
    }
    if (id === 'data' && layout) {
      layout.dataOffset = body
      layout.dataLength = Math.min(size, buffer.length - body)
      break
    }
    offset = body + size + (size % 2)
  }
  if (!layout || !layout.dataOffset) throw new Error('WAV 缺少 fmt/data 数据块')
  if (layout.bitsPerSample !== 16) throw new Error('仅支持 16bit WAV 音频')
  if (layout.sampleRate < 8000 || layout.sampleRate > 96000) throw new Error('WAV 采样率不受支持')
  if (layout.channels < 1 || layout.channels > 8) throw new Error('WAV 声道数不受支持')
  return layout
}

/** 解码为单声道 16bit PCM；多声道取平均，避免直接丢掉其他声道的内容。 */
export function decodeWavMono16(buffer: Buffer, targetRate?: number): DecodedWav {
  const layout = locateWav(buffer)
  const frames = Math.floor(layout.dataLength / (layout.channels * 2))
  const mono = new Int16Array(frames)
  for (let frame = 0; frame < frames; frame += 1) {
    let sum = 0
    for (let channel = 0; channel < layout.channels; channel += 1) {
      sum += buffer.readInt16LE(layout.dataOffset + (frame * layout.channels + channel) * 2)
    }
    mono[frame] = Math.max(-32768, Math.min(32767, Math.round(sum / layout.channels)))
  }
  const samples = targetRate && targetRate !== layout.sampleRate
    ? resamplePcm16(mono, layout.sampleRate, targetRate)
    : mono
  const sampleRate = targetRate || layout.sampleRate
  return { sampleRate, samples, durationSeconds: samples.length / sampleRate }
}

/** 线性插值重采样；仅用于把录音统一到 ASR 要求的 16kHz。 */
export function resamplePcm16(input: Int16Array, fromRate: number, toRate: number): Int16Array {
  if (fromRate === toRate || input.length === 0) return input
  const ratio = toRate / fromRate
  const length = Math.max(1, Math.round(input.length * ratio))
  const output = new Int16Array(length)
  const last = input.length - 1
  for (let index = 0; index < length; index += 1) {
    const position = index / ratio
    const left = Math.min(last, Math.floor(position))
    const right = Math.min(last, left + 1)
    const weight = position - left
    output[index] = Math.round(input[left] * (1 - weight) + input[right] * weight)
  }
  return output
}

/** 单声道 16bit PCM → WAV。 */
export function encodeWavMono16(samples: Int16Array, sampleRate: number): Buffer {
  const dataLength = samples.length * 2
  const buffer = Buffer.alloc(44 + dataLength)
  buffer.write('RIFF', 0, 'ascii')
  buffer.writeUInt32LE(36 + dataLength, 4)
  buffer.write('WAVE', 8, 'ascii')
  buffer.write('fmt ', 12, 'ascii')
  buffer.writeUInt32LE(16, 16)
  buffer.writeUInt16LE(1, 20)
  buffer.writeUInt16LE(1, 22)
  buffer.writeUInt32LE(sampleRate, 24)
  buffer.writeUInt32LE(sampleRate * 2, 28)
  buffer.writeUInt16LE(2, 32)
  buffer.writeUInt16LE(16, 34)
  buffer.write('data', 36, 'ascii')
  buffer.writeUInt32LE(dataLength, 40)
  Buffer.from(samples.buffer, samples.byteOffset, samples.byteLength).copy(buffer, 44)
  return buffer
}

/** 生成一段静音 WAV：用于「测试连接」时验证鉴权与端点，不发送真实用户音频。 */
export function buildSilenceWav(seconds = 1.2, sampleRate = 16000): Buffer {
  return encodeWavMono16(new Int16Array(Math.max(1, Math.round(seconds * sampleRate))), sampleRate)
}

export interface WavChunk {
  buffer: Buffer
  offsetSeconds: number
  durationSeconds: number
}

/** 按最长秒数切分 WAV（必要时先重采样为单声道），用于各家单请求时长限制。 */
export function chunkWav(buffer: Buffer, maxSeconds: number, targetRate?: number): WavChunk[] {
  const decoded = decodeWavMono16(buffer, targetRate)
  const maxSamples = Math.max(1, Math.floor(maxSeconds * decoded.sampleRate))
  if (decoded.samples.length <= maxSamples) {
    return [{ buffer: encodeWavMono16(decoded.samples, decoded.sampleRate), offsetSeconds: 0, durationSeconds: decoded.durationSeconds }]
  }
  const chunks: WavChunk[] = []
  for (let start = 0; start < decoded.samples.length; start += maxSamples) {
    const slice = decoded.samples.slice(start, Math.min(decoded.samples.length, start + maxSamples))
    chunks.push({
      buffer: encodeWavMono16(slice, decoded.sampleRate),
      offsetSeconds: start / decoded.sampleRate,
      durationSeconds: slice.length / decoded.sampleRate,
    })
  }
  return chunks
}

export function wavDurationSeconds(buffer: Buffer): number {
  return decodeWavMono16(buffer).durationSeconds
}

/** 只解析 WAV 头，不展开 PCM；上传大文件时用于快速校验与读取时长。 */
export function wavInfo(buffer: Buffer): { sampleRate: number; channels: number; durationSeconds: number } {
  const layout = locateWav(buffer)
  const frameBytes = layout.channels * 2
  return {
    sampleRate: layout.sampleRate,
    channels: layout.channels,
    durationSeconds: Math.max(0, layout.dataLength / frameBytes / layout.sampleRate),
  }
}
