/**
 * Chrome / Edge MV3 content-script adapter.
 * Routes all cross-origin calls and SSE streaming through background service worker.
 */

import { STORAGE_KEY } from '../core/config.js';
import { createSummaryApp } from '../ui/panel.js';

function arrayBufferToBase64(buf) {
  const bytes = new Uint8Array(buf);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const sub = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode.apply(null, sub);
  }
  return btoa(binary);
}

function base64ToArrayBuffer(b64) {
  const binary = atob(b64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

function createExtensionAdapter() {
  return {
    getValue(key, fallback) {
      return new Promise((resolve) => {
        chrome.storage.local.get([key], (result) => {
          if (chrome.runtime.lastError || result[key] === undefined) {
            resolve(fallback);
          } else {
            resolve(result[key]);
          }
        });
      });
    },

    setValue(key, value) {
      return new Promise((resolve, reject) => {
        chrome.storage.local.set({ [key]: value }, () => {
          if (chrome.runtime.lastError) {
            reject(new Error(chrome.runtime.lastError.message));
          } else {
            resolve();
          }
        });
      });
    },

    getConfig() {
      return this.getValue(STORAGE_KEY, null);
    },

    setConfig(cfg) {
      return this.setValue(STORAGE_KEY, cfg);
    },

    onConfigChanged(cb) {
      chrome.storage.onChanged.addListener((changes, area) => {
        if (area === 'local' && changes[STORAGE_KEY]) {
          cb(changes[STORAGE_KEY].newValue);
        }
      });
    },

    request({ url, method = 'GET', headers = {}, data, responseType = 'text' }) {
      return new Promise((resolve, reject) => {
        chrome.runtime.sendMessage(
          { type: 'HTTP_REQUEST', url, method, headers, data, responseType },
          (resp) => {
            if (chrome.runtime.lastError) {
              reject(new Error(chrome.runtime.lastError.message));
              return;
            }
            if (!resp?.ok) {
              reject(new Error(resp?.error || '背景请求失败'));
              return;
            }
            resolve({ status: resp.status, data: resp.data });
          }
        );
      });
    },

    async requestBinary({ url, headers = {}, maxBytes }) {
      const resp = await new Promise((resolve, reject) => {
        chrome.runtime.sendMessage(
          { type: 'HTTP_REQUEST', url, method: 'GET', headers, responseType: 'base64', maxBytes },
          (r) => {
            if (chrome.runtime.lastError) {
              reject(new Error(chrome.runtime.lastError.message));
              return;
            }
            if (!r?.ok) {
              reject(new Error(r?.error || '音频下载失败'));
              return;
            }
            resolve(r);
          }
        );
      });
      return base64ToArrayBuffer(resp.data);
    },

    uploadAudio({ url, apiKey, audioBytes, filename, mimeType = 'audio/mp4', fields = {} }) {
      const audioBase64 = arrayBufferToBase64(audioBytes);
      return new Promise((resolve, reject) => {
        chrome.runtime.sendMessage(
          {
            type: 'ASR_UPLOAD',
            url,
            apiKey,
            audioBase64,
            filename: filename || 'audio.m4a',
            mimeType,
            fields,
          },
          (resp) => {
            if (chrome.runtime.lastError) {
              reject(new Error(chrome.runtime.lastError.message));
              return;
            }
            if (!resp?.ok) {
              reject(new Error(resp?.error || 'ASR 上传失败'));
              return;
            }
            resolve({ status: resp.status, data: resp.data });
          }
        );
      });
    },

    streamRequest({ url, method = 'POST', headers = {}, body, signal, onChunk }) {
      return new Promise((resolve, reject) => {
        if (signal?.aborted) {
          const err = new Error('aborted');
          err.name = 'AbortError';
          reject(err);
          return;
        }

        const port = chrome.runtime.connect({ name: 'bili-llm-stream' });
        let settled = false;

        const cleanup = () => {
          if (signal) signal.removeEventListener('abort', onAbort);
          try {
            port.disconnect();
          } catch {
            // ignore
          }
        };

        const onAbort = () => {
          if (settled) return;
          settled = true;
          try {
            port.postMessage({ type: 'ABORT' });
          } catch {
            // ignore
          }
          cleanup();
          const err = new Error('aborted');
          err.name = 'AbortError';
          reject(err);
        };

        if (signal) signal.addEventListener('abort', onAbort, { once: true });

        port.onMessage.addListener((msg) => {
          if (settled) return;
          if (msg.type === 'CHUNK') {
            try {
              if (onChunk) onChunk(msg.chunk);
            } catch (err) {
              settled = true;
              cleanup();
              reject(err);
            }
          } else if (msg.type === 'DONE') {
            settled = true;
            cleanup();
            resolve();
          } else if (msg.type === 'ERROR') {
            settled = true;
            cleanup();
            reject(new Error(msg.error || '流式请求失败'));
          }
        });

        port.onDisconnect.addListener(() => {
          if (!settled) {
            settled = true;
            if (signal) signal.removeEventListener('abort', onAbort);
            reject(new Error('与扩展后台的连接已断开'));
          }
        });

        port.postMessage({ type: 'START', url, method, headers, body });
      });
    },
  };
}

const app = createSummaryApp(createExtensionAdapter(), __CSS_TEXT__);
app.start().catch((err) => console.error('[BiliSummary]', err));
