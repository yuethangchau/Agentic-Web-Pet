const escapeHtml = (value: string): string =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Tiny, safe Markdown -> HTML. Escapes first, then applies a small subset. */
export function markdownToHtml(md: string): string {
  const codeBlocks: string[] = [];
  let text = md.replace(/```(\w+)?\n([\s\S]*?)```/g, (_, lang: string | undefined, code: string) => {
    codeBlocks.push(
      `<pre class="awc-code"><code data-lang="${escapeHtml(lang ?? '')}">${escapeHtml(code)}</code></pre>`
    );
    return `\u0000CODE${codeBlocks.length - 1}\u0000`;
  });

  text = escapeHtml(text)
    .replace(/^###### (.*)$/gm, '<h6>$1</h6>')
    .replace(/^##### (.*)$/gm, '<h5>$1</h5>')
    .replace(/^#### (.*)$/gm, '<h4>$1</h4>')
    .replace(/^### (.*)$/gm, '<h3>$1</h3>')
    .replace(/^## (.*)$/gm, '<h2>$1</h2>')
    .replace(/^# (.*)$/gm, '<h1>$1</h1>')
    .replace(/^&gt; (.*)$/gm, '<blockquote>$1</blockquote>')
    .replace(/`([^`\n]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[\s(])\*([^*\n]+)\*/g, '$1<em>$2</em>')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');

  const out: string[] = [];
  let list: 'ul' | 'ol' | null = null;

  for (const line of text.split('\n')) {
    const item = line.match(/^\s*[-*+]\s+(.*)$/);
    const ordered = item ? null : line.match(/^\s*\d+[.)]\s+(.*)$/);
    const match = item ?? ordered;

    if (match) {
      const tag = item ? 'ul' : 'ol';
      if (list !== tag) {
        if (list) out.push(`</${list}>`);
        out.push(`<${tag}>`);
        list = tag;
      }
      out.push(`<li>${match[1]}</li>`);
      continue;
    }

    if (list) {
      out.push(`</${list}>`);
      list = null;
    }

    const trimmed = line.trim();
    if (!trimmed) out.push('');
    else if (/^\u0000CODE\d+\u0000$/.test(trimmed)) out.push(trimmed);
    else if (/^<(h\d|blockquote|pre)/.test(trimmed)) out.push(line);
    else out.push(`<p>${line}</p>`);
  }
  if (list) out.push(`</${list}>`);

  return out.join('\n').replace(/\u0000CODE(\d+)\u0000/g, (_, i: string) => codeBlocks[Number(i)]);
}
