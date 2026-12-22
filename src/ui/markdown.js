/**
 * Safe lightweight Markdown renderer with clickable Bilibili timestamp pills.
 * Escapes all HTML before applying formatting rules to prevent XSS.
 */

export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function parseTimestampToSeconds(label) {
  const parts = String(label || '').split(':').map((n) => Number.parseInt(n, 10));
  if (parts.some((n) => Number.isNaN(n) || n < 0)) return null;
  if (parts.length === 2) {
    return parts[0] * 60 + parts[1];
  }
  if (parts.length === 3) {
    return parts[0] * 3600 + parts[1] * 60 + parts[2];
  }
  return null;
}

function makeTsButton(ts) {
  const sec = parseTimestampToSeconds(ts);
  if (sec === null) return ts;
  return `<button type="button" class="bs-ts" data-sec="${sec}" title="跳转到 ${ts}">${ts}</button>`;
}

function linkifyTimestamps(escapedText) {
  // Match bracketed ranges [00:00-00:30] / ［00:00 - 00:30］ first
  let out = escapedText.replace(
    /[\[［](\d{1,2}:\d{2}(?::\d{2})?)\s*[-~—–到至]\s*(\d{1,2}:\d{2}(?::\d{2})?)[\]］]/g,
    (_, startTs, endTs) => `${makeTsButton(startTs)}-${makeTsButton(endTs)}`
  );
  // Match single [mm:ss] or [h:mm:ss] (including fullwidth brackets ［01:23］)
  out = out.replace(
    /[\[［](\d{1,2}:\d{2}(?::\d{2})?)[\]］]/g,
    (_, ts) => makeTsButton(ts)
  );
  return out;
}

function renderInline(raw) {
  // Protect inline code spans, while unwrapping backticked timestamps like `[00:37]` or `[00:00]-[00:30]`
  const codes = [];
  let text = escapeHtml(raw).replace(/`([^`\n]+)`/g, (_, code) => {
    const trimmed = code.trim();
    // Sole timestamp inside backticks: `00:37`, `[00:37]`, `［1:02:03］`
    const singleTs = trimmed.match(/^[\[［]?(\d{1,2}:\d{2}(?::\d{2})?)[\]］]?$/);
    if (singleTs) {
      return makeTsButton(singleTs[1]);
    }
    // Sole timestamp range inside backticks: `00:00-00:30`, `[00:00]-[00:30]`, `[00:00-00:30]`
    const rangeTs = trimmed.match(
      /^[\[［]?(\d{1,2}:\d{2}(?::\d{2})?)[\]］]?\s*[-~—–到至]\s*[\[［]?(\d{1,2}:\d{2}(?::\d{2})?)[\]］]?$/
    );
    if (rangeTs) {
      return `${makeTsButton(rangeTs[1])}-${makeTsButton(rangeTs[2])}`;
    }

    // If a code span contains bracketed timestamps (e.g. `[00:37] 主题`), keep them clickable inside
    const inner = linkifyTimestamps(code);
    const idx = codes.length;
    codes.push(`<code>${inner}</code>`);
    return `\u0000CODE${idx}\u0000`;
  });

  // Links [label](https://...)
  text = text.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
  // Bold + italic
  text = text.replace(/\*\*\*([^*]+)\*\*\*/g, '<strong><em>$1</em></strong>');
  text = text.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  text = text.replace(/(?<!\*)\*([^*\n]+)\*(?!\*)/g, '<em>$1</em>');
  // Timestamp buttons
  text = linkifyTimestamps(text);

  // Restore inline code
  text = text.replace(/\u0000CODE(\d+)\u0000/g, (_, idx) => codes[Number(idx)] || '');
  return text;
}

function splitTableRow(line) {
  const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  return trimmed.split('|').map((cell) => cell.trim());
}

export function renderMarkdown(markdownText) {
  if (!markdownText) return '';
  const source = String(markdownText).replace(/\r\n/g, '\n');

  // Extract fenced code blocks before line processing
  const codeBlocks = [];
  const textWithPlaceholders = source.replace(/```([a-zA-Z0-9_-]*)\n([\s\S]*?)```/g, (_, lang, code) => {
    const idx = codeBlocks.length;
    const langAttr = lang ? ` data-lang="${escapeHtml(lang)}"` : '';
    codeBlocks.push(`<pre class="bs-pre"><code${langAttr}>${escapeHtml(code.replace(/\n$/, ''))}</code></pre>`);
    return `\n\u0000BLOCK${idx}\u0000\n`;
  });

  const lines = textWithPlaceholders.split('\n');
  const html = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    const blockMatch = trimmed.match(/^\u0000BLOCK(\d+)\u0000$/);
    if (blockMatch) {
      html.push(codeBlocks[Number(blockMatch[1])] || '');
      i += 1;
      continue;
    }

    // Horizontal rule
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      html.push('<hr class="bs-hr">');
      i += 1;
      continue;
    }

    // Headings
    const hMatch = trimmed.match(/^(#{1,4})\s+(.*)$/);
    if (hMatch) {
      const level = Math.min(4, hMatch[1].length);
      html.push(`<h${level} class="bs-h${level}">${renderInline(hMatch[2])}</h${level}>`);
      i += 1;
      continue;
    }

    // Blockquote
    if (trimmed.startsWith('>')) {
      const qLines = [];
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        qLines.push(lines[i].trim().replace(/^>\s?/, ''));
        i += 1;
      }
      html.push(`<blockquote class="bs-quote">${qLines.map(renderInline).join('<br>')}</blockquote>`);
      continue;
    }

    // Markdown table
    if (
      trimmed.includes('|') &&
      i + 1 < lines.length &&
      /^\s*\|?[\s:-]+\|[\s|:-]+\|?\s*$/.test(lines[i + 1])
    ) {
      const headers = splitTableRow(trimmed);
      i += 2;
      const rows = [];
      while (i < lines.length && lines[i].trim().includes('|') && lines[i].trim() !== '') {
        rows.push(splitTableRow(lines[i]));
        i += 1;
      }
      const thead = `<thead><tr>${headers.map((h) => `<th>${renderInline(h)}</th>`).join('')}</tr></thead>`;
      const tbody = `<tbody>${rows
        .map((r) => `<tr>${headers.map((_, ci) => `<td>${renderInline(r[ci] ?? '')}</td>`).join('')}</tr>`)
        .join('')}</tbody>`;
      html.push(`<div class="bs-table-wrap"><table class="bs-table">${thead}${tbody}</table></div>`);
      continue;
    }

    // Unordered list
    if (/^[-*+]\s+/.test(trimmed)) {
      const items = [];
      while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
        items.push(lines[i].trim().replace(/^[-*+]\s+/, ''));
        i += 1;
      }
      html.push(`<ul class="bs-list">${items.map((it) => `<li>${renderInline(it)}</li>`).join('')}</ul>`);
      continue;
    }

    // Ordered list
    if (/^\d+\.\s+/.test(trimmed)) {
      const items = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        items.push(lines[i].trim().replace(/^\d+\.\s+/, ''));
        i += 1;
      }
      html.push(`<ol class="bs-list bs-ol">${items.map((it) => `<li>${renderInline(it)}</li>`).join('')}</ol>`);
      continue;
    }

    // Paragraph (merge consecutive plain lines)
    const pLines = [];
    while (
      i < lines.length &&
      lines[i].trim() !== '' &&
      !/^(#{1,4}\s+|>\s?|[-*+]\s+|\d+\.\s+|(-{3,}|\*{3,}|_{3,})$|\u0000BLOCK\d+\u0000$)/.test(lines[i].trim())
    ) {
      pLines.push(lines[i].trim());
      i += 1;
    }
    html.push(`<p class="bs-p">${pLines.map(renderInline).join('<br>')}</p>`);
  }

  return html.join('\n');
}
