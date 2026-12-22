# B站视频 AI 一键总结（油猴脚本 + Chrome/Edge 扩展）

一个零依赖、双端构建的 B 站视频 AI 总结工具：**开头先锐评**（是否纯情绪输出、有无内容价值、关键节点、争议内容），再生成带可点击 `[mm:ss]` 时间戳的结构化总结，并内置**常驻/全高视频 AI 聊天窗口**。支持**自定义模型 API Key** 与 **DeepSeek 4 路并发云端 ASR** 兜底。

---

## 一、一键安装油猴脚本（推荐）

请先在浏览器安装 [Tampermonkey](https://www.tampermonkey.net/)（篡改猴）或 Violentmonkey（暴力猴），然后点击下方任一链接即可一键安装 / 自动更新：

- **GitHub Raw 直装（支持自动更新）**：  
  [点击安装 bili-ai-summary.user.js](https://raw.githubusercontent.com/lonelymeko/bili-summary-plugin/main/dist/userscript/bili-ai-summary.user.js)
- **jsDelivr CDN 镜像（国内访问更快）**：  
  [点击安装 bili-ai-summary.user.js（CDN）](https://cdn.jsdelivr.net/gh/lonelymeko/bili-summary-plugin@main/dist/userscript/bili-ai-summary.user.js)

> 安装后刷新任意 B 站视频页（`bilibili.com/video/BV...`），右侧弹幕列表上方即出现 **AI B站总结** 卡片。首次请求第三方 API 域名时，油猴会弹出跨域授权提示，点击 **「总是允许」** 即可。

---

## 二、安装 Chrome / Edge 浏览器扩展（MV3）

1. 下载本仓库（或 `git clone https://github.com/lonelymeko/bili-summary-plugin.git`）。
2. 打开 `chrome://extensions/` 或 `edge://extensions/`，开启右上角 **「开发者模式」**。
3. 点击 **「加载已解压的扩展程序」**，选择仓库内的 `dist/extension` 目录。
4. 可在浏览器工具栏点击扩展图标快速填写 API Key，或在 B 站视频页卡片右上角点击 **⚙ 设置**。

---

## 三、核心功能

- **开头锐评（全模式置顶）**：在总结开头直给 4 项判定——是不是纯情绪输出/贩卖焦虑、是不是毫无内容价值的水视频、有无关键节点（附可点击 `[mm:ss]`）、有无争议内容或弹幕分歧。
- **三种总结模式**：`精炼` / `BiliLens 深度`（来源卡 → 时间轴 → 论据链 → 互动场 → 洞察层） / `学习笔记`。
- **视频 AI 聊天窗口**：常驻总结视图底部 + 顶部 **`💬`** 一键切换独立全高窗口；无需先点总结即可直接提问，会自动提取字幕/弹幕/ASR 后流式作答，内置快捷提问、停止生成与清空对话。
- **时间戳点击跳转**：点击总结、聊天或字幕原文里的 `[mm:ss]`，直接跳转 B 站播放器进度。
- **字幕 + 弹幕 + 音频兜底**：
  - 优先复用网页登录态提取官方字幕 / AI 字幕（`ai-zh`）与弹幕热点；
  - 无字幕时默认开启 **DeepSeek 云端 ASR**：在浏览器内将 B 站 DASH 音频解码为 16kHz 单声道 16-bit PCM WAV，按 75 秒切片并发（默认 4 路）调用 `/v1/tools/asr` 并按时间轴严格保序拼接；
  - 也支持切换 OpenAI Whisper / Groq Whisper / 硅基流动 SenseVoice，或启动本地 `faster-whisper` 桥接。
- **防截断与无缝续写**：`最大输出 Token` 默认设为 `0`（自动不限制，避免思考模型推理 token 占满被截断）；触发服务端长度上限时自动提醒并提供 **「继续生成」** 按钮。
- **导出与缓存**：支持复制 Markdown、导出 `.md` / `.srt`、字幕原文关键词搜索、本地总结缓存（LRU 20 条）、配置 JSON 导入/导出、明/暗色自动适配。

---

## 四、模型 API Key 与 ASR 配置

点击卡片右上角 **⚙ 设置**，内置预设：

- **DeepSeek**（`https://api.deepseek.com/v1`，默认 `deepseek-v4-flash`）
- **OpenAI**（`gpt-4o-mini` 等）
- **硅基流动 SiliconFlow**（`Qwen/Qwen2.5-72B-Instruct` 等）
- **Google Gemini**（原生 SSE 流式协议，自动过滤 `thought` 内部思考分片）
- **Anthropic Claude**（原生 Messages 流式协议）
- **OpenRouter**
- **本地 Ollama**（`http://127.0.0.1:11434/v1`，无需 API Key）
- **自定义 OpenAI 兼容接口**

### 无字幕视频音频转写（ASR）

- **云端 ASR（默认 · DeepSeek ASR）**：直接复用上方填写的 DeepSeek API Key，自动转 WAV + 75 秒切片 + 4 路并发调用 `POST /v1/tools/asr`；也可在设置中切换为 OpenAI Whisper / Groq Whisper / 硅基流动 SenseVoice。
- **关闭**：无字幕时仅基于弹幕线索归纳。
- **本地 ASR 桥接**：运行下方命令即可调用本机 `faster-whisper`（无时长限制）：

```bash
python3 local-asr-bridge/server.py --port 18765 --model small
```

---

## 五、本地开发与测试

```bash
npm run build   # 从 src/ 同步构建油猴脚本（dist/userscript/）与 MV3 扩展（dist/extension/）
npm test        # 运行单元测试与 VM 挂载冒烟测试（Node 内置 test runner）
```

---

## License

[MIT](./LICENSE) © 2026 lonelymeko
