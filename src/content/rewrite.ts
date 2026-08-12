import { findArticleRoot } from '../lib/extract';
import { markdownToHtml } from '../lib/markdown';
import type { Rewrite } from '../lib/types';

const HTML_ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;'
};

const escapeHtml = (value: string): string => value.replace(/[&<>"]/g, (c) => HTML_ESCAPES[c]);

let original: { root: HTMLElement; html: string } | null = null;

export function isRewritten(): boolean {
  return original !== null;
}

export function applyRewrite(result: Rewrite): void {
  const root = original?.root ?? findArticleRoot(document);
  original ??= { root, html: root.innerHTML };

  const wrap = document.createElement('div');
  wrap.className = 'awc-rewrite';
  wrap.setAttribute('data-awc', 'rewrite');
  wrap.innerHTML = `
    <div class="awc-rewrite-bar">
      <span class="awc-rewrite-tag">Rewritten · ${escapeHtml(result.label)}</span>
      <button class="awc-rewrite-restore" type="button">Restore original</button>
    </div>
    <div class="awc-rewrite-body">${markdownToHtml(result.markdown)}</div>`;
  wrap.querySelector('.awc-rewrite-restore')?.addEventListener('click', restoreOriginal);

  root.replaceChildren(wrap);
  root.scrollIntoView({ block: 'start', behavior: 'smooth' });
}

export function restoreOriginal(): void {
  if (!original) return;
  original.root.innerHTML = original.html;
  original = null;
}
