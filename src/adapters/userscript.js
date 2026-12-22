/**
 * Tampermonkey / Violentmonkey adapter.
 * Routes all cross-origin requests (hdslb subtitles, LLM API, ASR upload, local bridge)
 * through GM_xmlhttpRequest to bypass Bilibili CSP/CORS restrictions.
 */

import { STORAGE_KEY } from '../core/config.js';
import { createSummaryApp } from '../ui/panel.js';

function createUserscriptAdapter() {
  return {
    async getValue(key, fallback) {
      try {
        const raw = GM_getValue(key, undefined);
        if (raw === undefined) return fallback;
        if (typeof raw === 'string') {
          try {
            return JSON.parse(raw);
          } catch {
            return raw;
          }
        }
        return raw;
      } catch {
        return fallback;
      }
    },

    async setValue(key, value) {
      GM_setValue(key, value);
    },

    async getConfig() {
      return this.getValue(STORAGE_KEY, null);
    },

    async setConfig(cfg) {
      GM_setValue(STORAGE_KEY, cfg);
    },

    request({ url, method = 'GET', headers = {}, data, responseType = 'text', timeout = 30000 }) {
      return new Promise((resolve, reject) => {
        GM_xmlhttpRequest({
          method,
          url,
          headers,
          data,
          responseType,
          timeout,
          onload: (res) => {
            if (res.status >= 200 && res.status < 300) {
              resolve({ status: res.status, data: res.responseText || res.response, headers: res.responseHeaders });
            } else {
              const snippet = String(res.responseText || '').slice(0, 260);
              reject(new Error(`HTTP ${res.status}${snippet ? `: ${snippet}` : ''}`));
            }
          },
          onerror: () => reject(new Error(`网络请求失败: ${url}`)),
          ontimeout: () => reject(new Error(`请求超时: ${url}`)),
        });
      });
    },

    requestBinary({ url, headers = {}, timeout = 90000 }) {
      return new Promise((resolve, reject) => {
        GM_xmlhttpRequest({
          method: 'GET',
          url,
          headers,
          responseType: 'arraybuffer',
          timeout,
          onload: (res) => {
            if (res.status >= 200 && res.status < 300 && res.response) {
              resolve(res.response);
            } else {
              reject(new Error(`音频下载 HTTP ${res.status}`));
            }
          },
          onerror: () => reject(new Error('音频下载网络错误')),
          ontimeout: () => reject(new Error('音频下载超时')),
        });
      });
    },

    uploadAudio({ url, apiKey, audioBytes, filename, mimeType = 'audio/mp4', fields = {}, timeout = 180000 }) {
      return new Promise((resolve, reject) => {
        const form = new FormData();
        const blob = new Blob([audioBytes], { type: mimeType });
        form.append('file', blob, filename || 'audio.m4a');
        for (const [k, v] of Object.entries(fields)) {
          if (v !== undefined && v !== null && v !== '') {
            form.append(k, String(v));
          }
        }
        const headers = {};
        if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

        GM_xmlhttpRequest({
          method: 'POST',
          url,
          headers,
          data: form,
          timeout,
          onload: (res) => {
            if (res.status >= 200 && res.status < 300) {
              resolve({ status: res.status, data: res.responseText });
            } else {
              const snippet = String(res.responseText || '').slice(0, 300);
              reject(new Error(`ASR HTTP ${res.status}: ${snippet}`));
            }
          },
          onerror: () => reject(new Error(`ASR 上传网络失败: ${url}`)),
          ontimeout: () => reject(new Error('ASR 转写请求超时')),
        });
      });
    },

    streamRequest({ url, method = 'POST', headers = {}, body, signal, onChunk, timeout = 120000 }) {
      return new Promise((resolve, reject) => {
        if (signal?.aborted) {
          const err = new Error('aborted');
          err.name = 'AbortError';
          reject(err);
          return;
        }

        let lastLen = 0;
        let settled = false;

        const handle = GM_xmlhttpRequest({
          method,
          url,
          headers,
          data: body,
          responseType: 'text',
          timeout,
          onprogress: (res) => {
            if (settled) return;
            const text = res.responseText || '';
            if (text.length > lastLen) {
              const delta = text.slice(lastLen);
              lastLen = text.length;
              try {
                if (onChunk) onChunk(delta);
              } catch (err) {
                settled = true;
                handle?.abort?.();
                reject(err);
              }
            }
          },
          onload: (res) => {
            if (settled) return;
            settled = true;
            if (signal) signal.removeEventListener('abort', onAbort);
            if (res.status >= 200 && res.status < 300) {
              const text = res.responseText || '';
              if (text.length > lastLen) {
                try {
                  if (onChunk) onChunk(text.slice(lastLen));
                } catch (err) {
                  reject(err);
                  return;
                }
              }
              resolve();
            } else {
              const snippet = String(res.responseText || '').slice(0, 320);
              reject(new Error(`模型接口 HTTP ${res.status}${snippet ? `: ${snippet}` : ''}`));
            }
          },
          onerror: () => {
            if (settled) return;
            settled = true;
            if (signal) signal.removeEventListener('abort', onAbort);
            reject(new Error('模型接口网络错误，请检查 Base URL 或域名授权'));
          },
          ontimeout: () => {
            if (settled) return;
            settled = true;
            if (signal) signal.removeEventListener('abort', onAbort);
            reject(new Error('模型接口响应超时'));
          },
        });

        const onAbort = () => {
          if (settled) return;
          settled = true;
          try {
            handle?.abort?.();
          } catch {
            // ignore
          }
          const err = new Error('aborted');
          err.name = 'AbortError';
          reject(err);
        };
        if (signal) signal.addEventListener('abort', onAbort, { once: true });
      });
    },

    registerMenus({ openSettings, triggerSummary }) {
      if (typeof GM_registerMenuCommand === 'function') {
        GM_registerMenuCommand('一键总结当前 B站视频', triggerSummary);
        GM_registerMenuCommand('打开 B站总结设置（API Key）', openSettings);
      }
    },
  };
}

const app = createSummaryApp(createUserscriptAdapter(), __CSS_TEXT__);
app.start().catch((err) => console.error('[BiliSummary]', err));
