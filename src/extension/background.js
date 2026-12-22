/**
 * Chrome / Edge MV3 background service worker.
 * Handles cross-origin HTTP requests, binary audio downloads, ASR FormData uploads,
 * and streaming LLM SSE connections over a long-lived Port.
 */

function arrayBufferToBase64(buf) {
  const bytes = new Uint8Array(buf);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function base64ToUint8Array(b64) {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type === 'HTTP_REQUEST') {
    (async () => {
      try {
        const resp = await fetch(msg.url, {
          method: msg.method || 'GET',
          headers: msg.headers || {},
          body: msg.data !== undefined && msg.method !== 'GET' ? msg.data : undefined,
        });
        if (!resp.ok) {
          const text = await resp.text().catch(() => '');
          sendResponse({
            ok: false,
            error: `HTTP ${resp.status}${text ? `: ${text.slice(0, 260)}` : ''}`,
          });
          return;
        }
        if (msg.responseType === 'base64') {
          const lenHeader = Number(resp.headers.get('content-length') || 0);
          if (msg.maxBytes && lenHeader > msg.maxBytes) {
            sendResponse({
              ok: false,
              error: `音频大小 ${(lenHeader / (1024 * 1024)).toFixed(1)} MB 超过上限`,
            });
            return;
          }
          const buf = await resp.arrayBuffer();
          if (msg.maxBytes && buf.byteLength > msg.maxBytes) {
            sendResponse({
              ok: false,
              error: `音频大小 ${(buf.byteLength / (1024 * 1024)).toFixed(1)} MB 超过上限`,
            });
            return;
          }
          sendResponse({ ok: true, status: resp.status, data: arrayBufferToBase64(buf) });
          return;
        }
        const text = await resp.text();
        sendResponse({ ok: true, status: resp.status, data: text });
      } catch (err) {
        sendResponse({ ok: false, error: err?.message || '网络请求失败' });
      }
    })();
    return true; // keep channel open for async sendResponse
  }

  if (msg?.type === 'ASR_UPLOAD') {
    (async () => {
      try {
        const bytes = base64ToUint8Array(msg.audioBase64);
        const form = new FormData();
        form.append('file', new Blob([bytes], { type: msg.mimeType || 'audio/mp4' }), msg.filename || 'audio.m4a');
        for (const [k, v] of Object.entries(msg.fields || {})) {
          if (v !== undefined && v !== null && v !== '') {
            form.append(k, String(v));
          }
        }
        const headers = {};
        if (msg.apiKey) {
          headers.Authorization = `Bearer ${msg.apiKey}`;
        }
        const resp = await fetch(msg.url, {
          method: 'POST',
          headers,
          body: form,
        });
        const text = await resp.text();
        if (!resp.ok) {
          sendResponse({ ok: false, error: `ASR HTTP ${resp.status}: ${text.slice(0, 300)}` });
          return;
        }
        sendResponse({ ok: true, status: resp.status, data: text });
      } catch (err) {
        sendResponse({ ok: false, error: err?.message || 'ASR 上传失败' });
      }
    })();
    return true;
  }

  return false;
});

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== 'bili-llm-stream') return;
  let controller = null;
  let closed = false;

  const safePost = (payload) => {
    if (!closed) {
      try {
        port.postMessage(payload);
      } catch {
        closed = true;
      }
    }
  };

  port.onDisconnect.addListener(() => {
    closed = true;
    if (controller) {
      controller.abort();
      controller = null;
    }
  });

  port.onMessage.addListener(async (msg) => {
    if (msg?.type === 'ABORT') {
      if (controller) {
        controller.abort();
        controller = null;
      }
      return;
    }

    if (msg?.type === 'START') {
      controller = new AbortController();
      try {
        const resp = await fetch(msg.url, {
          method: msg.method || 'POST',
          headers: msg.headers || {},
          body: msg.body,
          signal: controller.signal,
        });
        if (!resp.ok) {
          const text = await resp.text().catch(() => '');
          safePost({
            type: 'ERROR',
            error: `模型接口 HTTP ${resp.status}${text ? `: ${text.slice(0, 320)}` : ''}`,
          });
          return;
        }
        if (!resp.body) {
          const text = await resp.text();
          safePost({ type: 'CHUNK', chunk: text });
          safePost({ type: 'DONE' });
          return;
        }
        const reader = resp.body.getReader();
        const decoder = new TextDecoder();
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          if (value) {
            safePost({ type: 'CHUNK', chunk: decoder.decode(value, { stream: true }) });
          }
        }
        const tail = decoder.decode();
        if (tail) safePost({ type: 'CHUNK', chunk: tail });
        safePost({ type: 'DONE' });
      } catch (err) {
        if (err?.name === 'AbortError') {
          safePost({ type: 'ERROR', error: 'aborted' });
        } else {
          safePost({ type: 'ERROR', error: err?.message || '流式请求失败' });
        }
      } finally {
        controller = null;
      }
    }
  });
});
