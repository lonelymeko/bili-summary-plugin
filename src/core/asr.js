/**
 * Audio transcription fallbacks for subtitle-less videos:
 *   1. DeepSeek Cloud ASR (POST /v1/tools/asr) — default, decodes to 16kHz mono WAV and auto-chunks at 75s
 *   2. OpenAI-compatible Cloud ASR (/audio/transcriptions: OpenAI Whisper, Groq, SiliconFlow SenseVoice)
 *   3. Optional Local ASR Bridge (reuses local bili-watch + bilibili-video-parser faster-whisper)
 */

import { normalizeBaseUrl } from './config.js';
import { formatTimestamp } from './bilibili.js';

export function buildDeepSeekAsrUrl(baseUrl) {
  const clean = normalizeBaseUrl(baseUrl || 'https://api.deepseek.com/v1');
  if (/\/tools\/asr$/i.test(clean)) return clean;
  if (/\/v1$/i.test(clean)) return `${clean}/tools/asr`;
  return `${clean}/v1/tools/asr`;
}

export function isDeepSeekAsrConfig(config) {
  if (!config) return false;
  if (config.asrProtocol === 'deepseek' || config.asrPreset === 'deepseek') return true;
  const url = String(config.asrBaseUrl || '');
  if (/deepseek\.com/i.test(url) || /\/tools\/asr\/?$/i.test(url)) return true;
  return false;
}

export function resampleMonoLinear(samples, srcRate, targetRate = 16000) {
  if (!samples || samples.length === 0) return new Float32Array(0);
  if (srcRate === targetRate) return samples instanceof Float32Array ? samples : new Float32Array(samples);
  const ratio = srcRate / targetRate;
  const outLen = Math.max(1, Math.round(samples.length / ratio));
  const out = new Float32Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const pos = i * ratio;
    const idx = Math.floor(pos);
    const frac = pos - idx;
    const a = samples[idx] ?? 0;
    const b = samples[Math.min(idx + 1, samples.length - 1)] ?? a;
    out[i] = a + (b - a) * frac;
  }
  return out;
}

export function encodePcm16Wav(float32Samples, sampleRate = 16000) {
  const numSamples = float32Samples.length;
  const byteLength = 44 + numSamples * 2;
  const buffer = new ArrayBuffer(byteLength);
  const view = new DataView(buffer);

  const writeStr = (offset, str) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  // Standard 44-byte RIFF/WAVE header for 16-bit mono PCM
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + numSamples * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format = 1
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // byte rate = sampleRate * channels * bytesPerSample
  view.setUint16(32, 2, true); // block align
  view.setUint16(34, 16, true); // bits per sample
  writeStr(36, 'data');
  view.setUint32(40, numSamples * 2, true);

  let offset = 44;
  for (let i = 0; i < numSamples; i++) {
    const s = Math.max(-1, Math.min(1, float32Samples[i]));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    offset += 2;
  }
  return buffer;
}

export function sliceAudioSamples(samples, sampleRate = 16000, chunkSeconds = 75) {
  if (!samples || samples.length === 0) return [];
  const chunkLen = Math.max(1, Math.floor(sampleRate * chunkSeconds));
  const chunks = [];
  for (let startIdx = 0; startIdx < samples.length; startIdx += chunkLen) {
    const endIdx = Math.min(startIdx + chunkLen, samples.length);
    chunks.push({
      startSec: Math.round((startIdx / sampleRate) * 1000) / 1000,
      endSec: Math.round((endIdx / sampleRate) * 1000) / 1000,
      samples: samples.subarray(startIdx, endIdx),
    });
  }
  return chunks;
}

async function decodeAudioTo16kMono(audioBytes) {
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  if (!AudioCtx) {
    throw new Error('当前浏览器不支持 Web Audio API，无法将音频转为 WAV；可切换硅基流动/Groq ASR 或本地桥接');
  }
  const targetRate = 16000;
  const ctx = new AudioCtx();
  try {
    const decoded = await ctx.decodeAudioData(audioBytes.slice(0));
    const channels = decoded.numberOfChannels || 1;
    const len = decoded.length;
    const mono = new Float32Array(len);
    if (channels === 1) {
      mono.set(decoded.getChannelData(0));
    } else {
      for (let c = 0; c < channels; c++) {
        const ch = decoded.getChannelData(c);
        for (let i = 0; i < len; i++) {
          mono[i] += ch[i];
        }
      }
      for (let i = 0; i < len; i++) {
        mono[i] /= channels;
      }
    }

    if (decoded.sampleRate === targetRate) {
      return { samples: mono, sampleRate: targetRate };
    }

    const OfflineCtx = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    if (OfflineCtx) {
      try {
        const targetFrames = Math.max(1, Math.ceil(decoded.duration * targetRate));
        const off = new OfflineCtx(1, targetFrames, targetRate);
        const buf = off.createBuffer(1, mono.length, decoded.sampleRate);
        buf.getChannelData(0).set(mono);
        const src = off.createBufferSource();
        src.buffer = buf;
        src.connect(off.destination);
        src.start(0);
        const rendered = await off.startRendering();
        return { samples: rendered.getChannelData(0), sampleRate: targetRate };
      } catch {
        // Fallback to linear resampling below
      }
    }

    return {
      samples: resampleMonoLinear(mono, decoded.sampleRate, targetRate),
      sampleRate: targetRate,
    };
  } finally {
    if (typeof ctx.close === 'function') {
      ctx.close().catch(() => {});
    }
  }
}

export function normalizeAsrResponse(data) {
  if (!data) return { segments: [], transcript: '' };

  if (typeof data === 'string') {
    const text = data.trim();
    return {
      segments: text ? [{ start: 0, end: 0, text }] : [],
      transcript: text,
    };
  }

  const rawSegments = Array.isArray(data.segments) ? data.segments : [];
  if (rawSegments.length > 0) {
    const segments = rawSegments
      .map((s) => ({
        start: Math.round(Number(s.start ?? 0) * 1000) / 1000,
        end: Math.round(Number(s.end ?? s.start ?? 0) * 1000) / 1000,
        text: String(s.text || '').trim(),
      }))
      .filter((s) => s.text);
    return {
      segments,
      transcript: segments.map((s) => `[${formatTimestamp(s.start)}] ${s.text}`).join('\n'),
    };
  }

  const text = String(data.text || data.transcript || '').trim();
  return {
    segments: text ? [{ start: 0, end: 0, text }] : [],
    transcript: text,
  };
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function transcribeViaDeepSeekAsr(
  audioBytes,
  meta,
  config,
  adapter,
  { onProgress, signal, concurrency = 4, decodeAudio = decodeAudioTo16kMono } = {}
) {
  const baseUrl = normalizeBaseUrl(config.asrBaseUrl || 'https://api.deepseek.com/v1');
  const apiKey = String(config.asrApiKey || config.apiKey || '').trim();
  const model = String(config.asrModel || 'deepseek-asr').trim();

  if (!baseUrl) {
    throw new Error('请先在设置中填写 DeepSeek ASR Base URL');
  }
  if (!apiKey) {
    throw new Error('请先在设置中填写 DeepSeek API Key（ASR 默认复用上方模型 Key）');
  }

  const endpoint = buildDeepSeekAsrUrl(baseUrl);
  if (typeof onProgress === 'function') {
    onProgress('正在浏览器内解码并切分 WAV 音频...');
  }
  const { samples, sampleRate } = await decodeAudio(audioBytes);
  const chunks = sliceAudioSamples(samples, sampleRate, 75);
  if (!chunks.length) {
    throw new Error('音频解码后为空，无法转写');
  }

  const workerCount = Math.min(Math.max(1, Number(concurrency) || 4), chunks.length);
  const results = new Array(chunks.length);
  let nextIndex = 0;
  let completed = 0;
  let firstError = null;

  if (typeof onProgress === 'function') {
    onProgress(`DeepSeek ASR 并发转写中（0/${chunks.length} 段，并发 ${workerCount}）...`);
  }

  async function processChunk(idx) {
    const chunk = chunks[idx];
    const wavBytes = encodePcm16Wav(chunk.samples, sampleRate);
    const filename = `${meta.bvid || 'audio'}_part${idx}.wav`;

    const upload = (fields) =>
      adapter.uploadAudio({
        url: endpoint,
        apiKey,
        audioBytes: wavBytes,
        filename,
        mimeType: 'audio/wav',
        fields,
      });

    let useModel = Boolean(model);
    let rateRetries = 0;
    let res;
    while (true) {
      if (signal?.aborted) {
        const err = new Error('aborted');
        err.name = 'AbortError';
        throw err;
      }
      try {
        res = await upload(useModel ? { model } : {});
        break;
      } catch (err) {
        const msg = String(err?.message || '');
        if (useModel && msg.includes('400') && /model/i.test(msg)) {
          useModel = false;
          continue;
        }
        if (msg.includes('429') && rateRetries < 2) {
          rateRetries += 1;
          await sleep(1500 * rateRetries);
          continue;
        }
        throw err;
      }
    }

    const payload = typeof res.data === 'string' ? JSON.parse(res.data) : res.data;
    const text = String(payload?.text || '').trim();
    if (text) {
      results[idx] = {
        start: chunk.startSec,
        end: chunk.endSec,
        text,
      };
    }

    completed += 1;
    if (typeof onProgress === 'function' && !firstError) {
      onProgress(`DeepSeek ASR 并发转写中（已完成 ${completed}/${chunks.length} 段）...`);
    }
  }

  async function worker() {
    while (true) {
      if (firstError) return;
      if (signal?.aborted) {
        const err = new Error('aborted');
        err.name = 'AbortError';
        firstError = err;
        return;
      }
      const idx = nextIndex;
      if (idx >= chunks.length) return;
      nextIndex += 1;
      try {
        await processChunk(idx);
      } catch (err) {
        if (!firstError) firstError = err;
        return;
      }
    }
  }

  await Promise.allSettled(Array.from({ length: workerCount }, () => worker()));
  if (firstError) {
    throw firstError;
  }

  const segments = results.filter(Boolean);
  if (!segments.length) {
    throw new Error('DeepSeek ASR 未返回有效文本');
  }

  return {
    sourceType: 'asr_cloud',
    language: 'auto',
    segments,
    transcript: segments.map((s) => `[${formatTimestamp(s.start)}] ${s.text}`).join('\n'),
  };
}

export async function transcribeViaCloudAsr(audioBytes, meta, config, adapter, opts = {}) {
  if (isDeepSeekAsrConfig(config)) {
    return transcribeViaDeepSeekAsr(audioBytes, meta, config, adapter, opts);
  }

  const baseUrl = normalizeBaseUrl(config.asrBaseUrl || config.baseUrl);
  const apiKey = String(config.asrApiKey || config.apiKey || '').trim();
  const model = String(config.asrModel || 'whisper-1').trim();

  if (!baseUrl) {
    throw new Error('请先在设置中填写云端 ASR Base URL');
  }
  if (!apiKey) {
    throw new Error('请先在设置中填写云端 ASR API Key（未填时会回退模型 Key）');
  }
  if (!model) {
    throw new Error('请先在设置中填写云端 ASR 模型名称');
  }

  const endpoint = `${baseUrl}/audio/transcriptions`;
  const filename = `${meta.bvid || 'audio'}.m4a`;

  let res;
  try {
    res = await adapter.uploadAudio({
      url: endpoint,
      apiKey,
      audioBytes,
      filename,
      mimeType: 'audio/mp4',
      fields: {
        model,
        response_format: 'verbose_json',
      },
    });
  } catch (err) {
    // Fallback for providers (e.g. SenseVoice) that may reject verbose_json
    const msg = String(err?.message || '');
    if (msg.includes('verbose_json') || msg.includes('response_format') || msg.includes('400')) {
      res = await adapter.uploadAudio({
        url: endpoint,
        apiKey,
        audioBytes,
        filename,
        mimeType: 'audio/mp4',
        fields: {
          model,
          response_format: 'json',
        },
      });
    } else {
      throw err;
    }
  }

  const payload = typeof res.data === 'string' ? JSON.parse(res.data) : res.data;
  const normalized = normalizeAsrResponse(payload);
  if (!normalized.segments.length) {
    throw new Error('云端 ASR 未返回有效文本');
  }
  return {
    sourceType: 'asr_cloud',
    language: payload?.language || 'auto',
    segments: normalized.segments,
    transcript: normalized.transcript,
  };
}

export async function checkLocalBridgeHealth(bridgeUrl, adapter) {
  const base = normalizeBaseUrl(bridgeUrl || 'http://127.0.0.1:18765');
  const resp = await adapter.request({
    url: `${base}/health`,
    method: 'GET',
    responseType: 'text',
  });
  return typeof resp.data === 'string' ? JSON.parse(resp.data) : resp.data;
}

export async function transcribeViaLocalBridge(audioBytesOrNull, meta, config, adapter) {
  const base = normalizeBaseUrl(config.localBridgeUrl || 'http://127.0.0.1:18765');
  const endpoint = `${base}/transcribe`;

  let resp;
  if (audioBytesOrNull && audioBytesOrNull.byteLength > 0) {
    resp = await adapter.uploadAudio({
      url: endpoint,
      apiKey: '',
      audioBytes: audioBytesOrNull,
      filename: `${meta.bvid || 'audio'}.m4a`,
      mimeType: 'audio/mp4',
      fields: {
        bvid: meta.bvid || '',
        language: 'zh',
      },
    });
  } else {
    resp = await adapter.request({
      url: endpoint,
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      data: JSON.stringify({
        url: meta.canonicalUrl,
        bvid: meta.bvid,
        page: meta.page || 1,
        cid: meta.cid,
        language: 'zh',
      }),
      responseType: 'text',
    });
  }

  const payload = typeof resp.data === 'string' ? JSON.parse(resp.data) : resp.data;
  if (payload?.ok === false) {
    throw new Error(payload.message || '本地 ASR 桥接转写失败');
  }
  const normalized = normalizeAsrResponse(payload);
  if (!normalized.segments.length) {
    throw new Error('本地 ASR 桥接未返回有效文本');
  }
  return {
    sourceType: 'asr_local',
    language: payload?.language || 'zh',
    segments: normalized.segments,
    transcript: normalized.transcript,
  };
}
