import type { Page } from './types';

/** Readability-lite: good enough article extraction without a 100kb dependency. */

const BLOCK_SELECTOR = 'article, main, [role="main"], .post, .entry-content, .article-body, #content';
const NOISE =
  'script,style,noscript,svg,nav,header,footer,aside,form,iframe,button,.ad,.ads,.advert,.newsletter,.cookie,.social,.comments,.related';

function scoreNode(el: HTMLElement): number {
  const paragraphs = el.querySelectorAll('p').length;
  const links = el.querySelectorAll('a').length;
  // A selector like [role="main"] can match an SVG element, which has no innerText.
  return (el.innerText || '').length + paragraphs * 120 - links * 40;
}

/** Pick the element most likely to hold the main content. */
export function findArticleRoot(doc: Document = document): HTMLElement {
  const candidates = [...doc.querySelectorAll<HTMLElement>(BLOCK_SELECTOR)];
  if (!candidates.length) candidates.push(doc.body);

  let best = doc.body;
  let bestScore = -Infinity;
  for (const el of candidates) {
    const score = scoreNode(el);
    if (score > bestScore) {
      bestScore = score;
      best = el;
    }
  }
  return best;
}

export function extractPage(doc: Document = document, maxChars = 12000): Page {
  const clone = findArticleRoot(doc).cloneNode(true) as HTMLElement;
  clone.querySelectorAll(NOISE).forEach((node) => node.remove());

  const text = (clone.innerText || clone.textContent || '')
    .replace(/[ \t\u00a0]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return {
    title: doc.title,
    url: location.href,
    site: location.hostname,
    text: text.slice(0, maxChars),
    truncated: text.length > maxChars
  };
}

/** Paragraph-level blocks used for inline badges and in-place rewriting. */
export function contentBlocks(root: HTMLElement = findArticleRoot(), min = 120): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>('p, li, h2, h3, blockquote')].filter((el) => {
    if (el.closest('[data-awc]')) return false;
    return (el.innerText || '').trim().length >= min || /^h[23]$/i.test(el.tagName);
  });
}

/** HTML -> text without DOMParser (service workers have no DOM). */
export function htmlToText(html: string, maxChars = 12000): string {
  const text = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(br|\/p|\/div|\/li|\/tr|\/h[1-6])>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCharCode(Number(code)))
    .replace(/[ \t\u00a0]+/g, ' ')
    .replace(/\n\s*\n\s*\n+/g, '\n\n')
    .trim();
  return text.slice(0, maxChars);
}
