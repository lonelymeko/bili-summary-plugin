/**
 * Zero-dependency bundler for bili-summary-plugin.
 * Builds both:
 *   1. dist/userscript/bili-ai-summary.user.js  (Tampermonkey / Violentmonkey)
 *   2. dist/extension/                          (Chrome / Edge MV3 extension)
 */

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist');
const USERSCRIPT_DIR = path.join(DIST, 'userscript');
const EXT_DIR = path.join(DIST, 'extension');
const ICONS_DIR = path.join(EXT_DIR, 'icons');

const CORE_FILES = [
  'src/core/md5.js',
  'src/core/config.js',
  'src/core/bilibili.js',
  'src/core/asr.js',
  'src/core/llm.js',
  'src/ui/markdown.js',
  'src/ui/panel.js',
];

const USERSCRIPT_HEADER = `// ==UserScript==
// @name         B站视频 AI 一键总结
// @namespace    https://github.com/lonelymeko/bili-summary-plugin
// @version      1.0.4
// @description  一键总结 B 站视频（官方/AI字幕 → 弹幕热点 → DeepSeek 并发云端/本地 ASR 音频转写），开头锐评 + 视频 AI 聊天窗口 + 自定义模型 API Key。
// @author       lonelymeko
// @license      MIT
// @homepageURL  https://github.com/lonelymeko/bili-summary-plugin
// @supportURL   https://github.com/lonelymeko/bili-summary-plugin/issues
// @updateURL    https://raw.githubusercontent.com/lonelymeko/bili-summary-plugin/main/dist/userscript/bili-ai-summary.user.js
// @downloadURL  https://raw.githubusercontent.com/lonelymeko/bili-summary-plugin/main/dist/userscript/bili-ai-summary.user.js
// @match        https://www.bilibili.com/video/*
// @match        https://www.bilibili.com/bangumi/play/*
// @match        https://www.bilibili.com/list/*
// @match        https://www.bilibili.com/festival/*
// @icon         https://www.bilibili.com/favicon.ico
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_xmlhttpRequest
// @grant        GM_registerMenuCommand
// @connect      *
// @connect      127.0.0.1
// @connect      localhost
// @connect      aisubtitle.hdslb.com
// @connect      i0.hdslb.com
// @connect      comment.bilibili.com
// @connect      api.bilibili.com
// @connect      api.deepseek.com
// @connect      api.openai.com
// @connect      api.siliconflow.cn
// @connect      generativelanguage.googleapis.com
// @connect      api.anthropic.com
// @connect      openrouter.ai
// @connect      api.groq.com
// @run-at       document-idle
// ==/UserScript==
`;

function stripModuleSyntax(source, filePath) {
  let out = source;
  // Remove single-line and multi-line ES import statements
  out = out.replace(/^\s*import\s+[\s\S]*?from\s+['"][^'"]+['"];?\s*$/gm, '');
  out = out.replace(/^\s*import\s+['"][^'"]+['"];?\s*$/gm, '');
  // Replace export declarations with plain declarations
  out = out.replace(/^export\s+(async\s+)?function\s+/gm, '$1function ');
  out = out.replace(/^export\s+(const|let|var|class)\s+/gm, '$1 ');
  out = out.replace(/^export\s+default\s+/gm, '');
  out = out.replace(/^export\s*\{[^}]*\};?\s*$/gm, '');
  return `\n/* === ${filePath} === */\n${out.trim()}\n`;
}

function bundleTarget(adapterPath, cssText) {
  const parts = [];
  for (const rel of CORE_FILES) {
    const abs = path.join(ROOT, rel);
    const code = fs.readFileSync(abs, 'utf8');
    parts.push(stripModuleSyntax(code, rel));
  }
  const adapterCode = fs
    .readFileSync(path.join(ROOT, adapterPath), 'utf8')
    .replaceAll('__CSS_TEXT__', JSON.stringify(cssText));
  if (adapterCode.includes('__CSS_TEXT__')) {
    throw new Error(`Unreplaced __CSS_TEXT__ placeholder in ${adapterPath}`);
  }
  parts.push(stripModuleSyntax(adapterCode, adapterPath));

  const bundled = `(function () {\n'use strict';\n${parts.join('\n')}\n})();\n`;
  if (bundled.includes('__CSS_TEXT__')) {
    throw new Error(`Unreplaced __CSS_TEXT__ placeholder in bundled output for ${adapterPath}`);
  }
  return bundled;
}

// Pure-Node PNG generator for crisp gradient rounded-square icons (no external deps)
function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc ^= buf[i];
    for (let j = 0; j < 8; j++) {
      crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function generateIconPng(size) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  const radius = size * 0.24;

  for (let y = 0; y < size; y++) {
    const rowStart = y * (size * 4 + 1);
    raw[rowStart] = 0; // PNG filter type: None
    for (let x = 0; x < size; x++) {
      const px = rowStart + 1 + x * 4;
      // Rounded-square SDF
      const dx = Math.max(radius - x, 0, x - (size - 1 - radius));
      const dy = Math.max(radius - y, 0, y - (size - 1 - radius));
      const dist = Math.hypot(dx, dy);
      if (dist > radius + 0.8) {
        raw[px] = 0;
        raw[px + 1] = 0;
        raw[px + 2] = 0;
        raw[px + 3] = 0;
        continue;
      }
      const alpha = dist > radius ? Math.round((1 - (dist - radius) / 0.8) * 255) : 255;

      // Gradient #fb7299 -> #00aeec
      const t = (x + y) / (2 * Math.max(1, size - 1));
      let r = Math.round(251 * (1 - t) + 0 * t);
      let g = Math.round(114 * (1 - t) + 174 * t);
      let b = Math.round(153 * (1 - t) + 236 * t);

      // Draw crisp white spark/play glyph in the center
      const nx = (x + 0.5) / size;
      const ny = (y + 0.5) / size;
      const inPlay =
        nx >= 0.36 &&
        nx <= 0.72 &&
        Math.abs(ny - 0.5) <= (0.72 - nx) * 0.62;
      if (inPlay) {
        r = 255;
        g = 255;
        b = 255;
      }

      raw[px] = r;
      raw[px + 1] = g;
      raw[px + 2] = b;
      raw[px + 3] = alpha;
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const idat = zlib.deflateSync(raw);
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([sig, pngChunk('IHDR', ihdr), pngChunk('IDAT', idat), pngChunk('IEND', Buffer.alloc(0))]);
}

function main() {
  fs.mkdirSync(USERSCRIPT_DIR, { recursive: true });
  fs.mkdirSync(ICONS_DIR, { recursive: true });

  const cssText = fs.readFileSync(path.join(ROOT, 'src/ui/styles.css'), 'utf8');

  // 1. Build Tampermonkey Userscript
  const userscriptBody = bundleTarget('src/adapters/userscript.js', cssText);
  const userscriptOut = path.join(USERSCRIPT_DIR, 'bili-ai-summary.user.js');
  fs.writeFileSync(userscriptOut, USERSCRIPT_HEADER + '\n' + userscriptBody, 'utf8');

  // 2. Build Chrome / Edge MV3 Extension
  const contentBody = bundleTarget('src/adapters/extension.js', cssText);
  fs.writeFileSync(path.join(EXT_DIR, 'content.js'), contentBody, 'utf8');

  for (const name of ['manifest.json', 'background.js', 'popup.html', 'popup.js']) {
    fs.copyFileSync(path.join(ROOT, 'src/extension', name), path.join(EXT_DIR, name));
  }

  for (const size of [16, 48, 128]) {
    fs.writeFileSync(path.join(ICONS_DIR, `icon${size}.png`), generateIconPng(size));
  }

  console.log('Build succeeded:');
  console.log(`  - Userscript : ${path.relative(ROOT, userscriptOut)} (${(fs.statSync(userscriptOut).size / 1024).toFixed(1)} KB)`);
  console.log(`  - Extension  : ${path.relative(ROOT, EXT_DIR)}/`);
}

main();
