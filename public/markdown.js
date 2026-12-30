/**
 * Safe, XSS-proof Markdown renderer.
 * All raw input is HTML-escaped before any Markdown syntax is converted to tags.
 */
(function (global) {
  function escapeHtml(text) {
    return String(text ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function sanitizeUrl(rawUrl) {
    const url = String(rawUrl ?? '').trim();
    if (/^(https?:\/\/|mailto:|\/)/i.test(url)) {
      return escapeHtml(url);
    }
    return null;
  }

  function renderInline(escapedLine) {
    // Hold inline code spans out of further formatting
    const codeTokens = [];
    let out = escapedLine.replace(/`([^`]+)`/g, (_, code) => {
      const idx = codeTokens.push(`<code>${code}</code>`) - 1;
      return `\u0000CODE${idx}\u0000`;
    });

    // Links: [label](url)
    out = out.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (match, label, rawUrl) => {
      const unescapedUrl = rawUrl
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'");
      const safe = sanitizeUrl(unescapedUrl);
      if (!safe) return match;
      const isExternal = /^https?:\/\//i.test(unescapedUrl);
      const attrs = isExternal ? ' target="_blank" rel="noopener noreferrer"' : '';
      return `<a href="${safe}"${attrs}>${label}</a>`;
    });

    // Bold & Italic
    out = out.replace(/\*\*\*([^*]+)\*\*\*/g, '<strong><em>$1</em></strong>');
    out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    out = out.replace(/__([^_]+)__/g, '<strong>$1</strong>');
    out = out.replace(/(^|[\s(])\*([^*\n]+)\*(?=[\s).,!?;:]|$)/g, '$1<em>$2</em>');
    out = out.replace(/(^|[\s(])_([^_\n]+)_(?=[\s).,!?;:]|$)/g, '$1<em>$2</em>');
    out = out.replace(/~~([^~]+)~~/g, '<del>$1</del>');

    // Restore code tokens
    out = out.replace(/\u0000CODE(\d+)\u0000/g, (_, idx) => codeTokens[Number(idx)] || '');
    return out;
  }

  function renderMarkdown(markdown) {
    const normalized = String(markdown ?? '').replace(/\r\n/g, '\n');

    // Extract fenced code blocks before escaping paragraphs
    const codeBlocks = [];
    const withPlaceholders = normalized.replace(
      /```([a-zA-Z0-9_-]*)\n([\s\S]*?)```/g,
      (_, lang, code) => {
        const langAttr = lang ? ` class="language-${escapeHtml(lang)}"` : '';
        const html = `<pre><code${langAttr}>${escapeHtml(code.replace(/\n$/, ''))}</code></pre>`;
        const idx = codeBlocks.push(html) - 1;
        return `\n\n\u0000BLOCK${idx}\u0000\n\n`;
      }
    );

    const blocks = withPlaceholders.split(/\n{2,}/);
    const rendered = [];

    for (const rawBlock of blocks) {
      const block = rawBlock.trim();
      if (!block) continue;

      const blockMatch = block.match(/^\u0000BLOCK(\d+)\u0000$/);
      if (blockMatch) {
        rendered.push(codeBlocks[Number(blockMatch[1])] || '');
        continue;
      }

      if (/^(-{3,}|\*{3,}|_{3,})$/.test(block)) {
        rendered.push('<hr>');
        continue;
      }

      const lines = block.split('\n');

      // Heading
      const headingMatch = lines.length === 1 && lines[0].match(/^(#{1,4})\s+(.+)$/);
      if (headingMatch) {
        const level = Math.min(4, Math.max(2, headingMatch[1].length));
        rendered.push(`<h${level}>${renderInline(escapeHtml(headingMatch[2].trim()))}</h${level}>`);
        continue;
      }

      // Blockquote
      if (lines.every((l) => /^>\s?/.test(l))) {
        const quoteText = lines.map((l) => escapeHtml(l.replace(/^>\s?/, ''))).join('<br>');
        rendered.push(`<blockquote>${renderInline(quoteText)}</blockquote>`);
        continue;
      }

      // Unordered list
      if (lines.every((l) => /^[-*+]\s+/.test(l.trim()))) {
        const items = lines
          .map((l) => `<li>${renderInline(escapeHtml(l.trim().replace(/^[-*+]\s+/, '')))}</li>`)
          .join('');
        rendered.push(`<ul>${items}</ul>`);
        continue;
      }

      // Ordered list
      if (lines.every((l) => /^\d+\.\s+/.test(l.trim()))) {
        const items = lines
          .map((l) => `<li>${renderInline(escapeHtml(l.trim().replace(/^\d+\.\s+/, '')))}</li>`)
          .join('');
        rendered.push(`<ol>${items}</ol>`);
        continue;
      }

      // Paragraph (handle single heading followed by lines gracefully)
      const paragraphHtml = lines
        .map((line) => renderInline(escapeHtml(line)))
        .join('<br>');
      rendered.push(`<p>${paragraphHtml}</p>`);
    }

    return rendered.join('\n');
  }

  global.InkwellMarkdown = {
    escapeHtml,
    renderMarkdown,
  };
})(window);
