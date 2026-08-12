import { isGitHubHost, parseRepo } from '../lib/github';
import type { CodeSnippet } from '../lib/types';
import { bg, bgAction, createShadowHost, h } from './ui';

/* ---------------- reading code out of the page ---------------- */

/** One rendered line of code, across the GitHub views: React blob, legacy table, diff. */
const LINE = '.react-file-line, td.blob-code, .diff-text-cell';

/** The blob view paints the whole file into a textarea, so a selection there has no DOM range. */
const CODE_TEXTAREA = '#read-only-cursor-text-area, [class*="reactBlobTextarea"], .react-blob-textarea';

const MAX_LINES = 400;
const MAX_CODE = 6000;
const MAX_CONTEXT = 2500;
const CONTEXT_LINES = 20;

const elementOf = (node: Node): Element | null => (node instanceof Element ? node : node.parentElement);

const textOf = (el: Element): string => (el.textContent ?? '').replace(/\u00a0/g, ' ').replace(/\s+$/, '');

/**
 * The current selection as a code snippet, or null if it isn't code.
 * Whole lines are used rather than the exact characters highlighted — half a line
 * explains nothing, and GitHub's line-number cells would come along for the ride.
 */
export function readCodeSelection(): CodeSnippet | null {
  const selection = window.getSelection();
  const text = selection?.toString().trim() ?? '';
  if (!selection || !text || selection.rangeCount === 0) return fromTextarea('');

  const range = selection.getRangeAt(0);
  const lines = codeLines(range);
  if (lines.length) return fromLines(lines, text);

  const block = elementOf(range.commonAncestorContainer)?.closest<HTMLElement>('pre, code');
  if (block) return fromBlock(block, text);

  // A focused textarea leaks its selection into the document but anchors it in its own
  // shadow tree, so nothing above matches and the range measures zero.
  return fromTextarea(text);
}

/**
 * The blob view's textarea keeps its selection after blur, so the range is read directly
 * rather than through the document selection, which cannot see inside a form control.
 */
function fromTextarea(domText: string): CodeSnippet | null {
  const active = document.activeElement;
  const el =
    active instanceof HTMLTextAreaElement && active.matches(CODE_TEXTAREA)
      ? active
      : document.querySelector<HTMLTextAreaElement>(CODE_TEXTAREA);
  if (!el) return null;

  const { value, selectionStart, selectionEnd } = el;
  if (selectionStart === null || selectionEnd === null || selectionEnd <= selectionStart) return null;

  // Guards against reusing a stale range when the live selection is elsewhere on the page.
  const picked = value.slice(selectionStart, selectionEnd);
  if (domText && !picked.includes(domText.slice(0, 40))) return null;

  // Grow out to whole lines, matching how the table-based views are read.
  const from = value.lastIndexOf('\n', selectionStart - 1) + 1;
  const nextBreak = value.indexOf('\n', selectionEnd);
  const to = nextBreak === -1 ? value.length : nextBreak;

  const selected = value.slice(from, to).split('\n').slice(0, MAX_LINES);
  const startLine = value.slice(0, from).split('\n').length;
  const endLine = startLine + selected.length - 1;
  const path = pathOf(el);

  return {
    code: selected.join('\n').slice(0, MAX_CODE),
    language: languageOf(el, path),
    path,
    repo: repoLabel(),
    startLine,
    endLine,
    isDiff: false,
    context: value
      .split('\n')
      .slice(Math.max(0, startLine - 1 - CONTEXT_LINES), endLine + CONTEXT_LINES)
      .join('\n')
      .slice(0, MAX_CONTEXT),
    url: location.href
  };
}

function codeLines(range: Range): HTMLElement[] {
  const anchor = elementOf(range.commonAncestorContainer);
  if (!anchor) return [];

  // A selection inside one line has that line as its common ancestor, so querying finds nothing.
  const single = anchor.closest<HTMLElement>(LINE);
  if (single) return [single];

  return [...anchor.querySelectorAll<HTMLElement>(LINE)]
    .filter((el) => range.intersectsNode(el))
    .slice(0, MAX_LINES);
}

function fromLines(lines: HTMLElement[], fallback: string): CodeSnippet {
  const isDiff = lines.some(
    (el) => el.matches('.diff-text-cell') || !!el.querySelector('[data-code-marker]') || !!el.closest('.diff-table')
  );
  const code = lines
    .map((el) => (isDiff ? `${markerOf(el) || ' '}${textOf(el)}` : textOf(el)))
    .join('\n')
    .trim();
  const numbers = lines.map(lineNumberOf).filter((n) => n > 0);
  const path = pathOf(lines[0]);

  return {
    code: (code || fallback).slice(0, MAX_CODE),
    language: languageOf(lines[0], path),
    path,
    repo: repoLabel(),
    startLine: numbers.length ? Math.min(...numbers) : 0,
    endLine: numbers.length ? Math.max(...numbers) : 0,
    isDiff,
    context: contextOf(lines),
    url: location.href
  };
}

/** Fenced code in a README, an issue or a PR comment — no line numbers to work with. */
function fromBlock(block: HTMLElement, text: string): CodeSnippet {
  const path = pathOf(block);
  const whole = textOf(block).slice(0, MAX_CONTEXT);
  return {
    code: text.slice(0, MAX_CODE),
    language: languageOf(block, path),
    path,
    repo: repoLabel(),
    startLine: 0,
    endLine: 0,
    isDiff: false,
    context: whole.trim() === text ? '' : whole,
    url: location.href
  };
}

function markerOf(el: HTMLElement): '+' | '-' | '' {
  const marker = el.querySelector<HTMLElement>('[data-code-marker]')?.dataset.codeMarker?.trim();
  if (marker === '+' || marker === '-') return marker;

  const classes = `${el.className} ${el.closest('tr')?.className ?? ''}`;
  if (/addition/.test(classes)) return '+';
  if (/deletion/.test(classes)) return '-';
  return '';
}

function lineNumberOf(el: HTMLElement): number {
  const own = /^LC?(\d+)$/.exec(el.id)?.[1] ?? el.dataset.lineNumber;
  if (own) return Number(own);

  // A diff row carries the base line then the head line; the head one is what reviewers cite.
  const cells = [...(el.closest('tr, .react-code-line-container')?.querySelectorAll<HTMLElement>('[data-line-number]') ?? [])];
  for (let i = cells.length - 1; i >= 0; i--) {
    const value = Number(cells[i].dataset.lineNumber);
    if (Number.isFinite(value) && value > 0) return value;
  }
  return 0;
}

function pathOf(el: Element): string {
  const holder = el.closest<HTMLElement>('[data-tagsearch-path], [data-path]');
  const tagged = holder?.dataset.tagsearchPath ?? holder?.dataset.path;
  if (tagged) return tagged;

  const fromUrl = /^\/[^/]+\/[^/]+\/(?:blob|blame|tree|raw)\/[^/]+\/(.+)$/.exec(location.pathname);
  return fromUrl ? decodeURIComponent(fromUrl[1]) : '';
}

function languageOf(el: Element, path: string): string {
  const tagged = el.closest<HTMLElement>('[data-tagsearch-lang]')?.dataset.tagsearchLang;
  if (tagged) return tagged;

  const fenced = el.closest('[class*="language-"], [class*="highlight-source-"]')?.className ?? '';
  const named = /(?:language|highlight-source)-([\w+#.-]+)/.exec(fenced)?.[1];
  return named ?? /\.([A-Za-z0-9]+)$/.exec(path)?.[1] ?? '';
}

function repoLabel(): string {
  const ref = parseRepo(location.href);
  return ref ? `${ref.owner}/${ref.repo}` : '';
}

function contextOf(lines: HTMLElement[]): string {
  const container = containerOf(lines[0]);
  if (!container) return '';

  const all = [...container.querySelectorAll<HTMLElement>(LINE)];
  const first = all.indexOf(lines[0]);
  const last = all.indexOf(lines[lines.length - 1]);
  if (first < 0 || last < 0) return '';

  return all
    .slice(Math.max(0, first - CONTEXT_LINES), last + 1 + CONTEXT_LINES)
    .map(textOf)
    .join('\n')
    .slice(0, MAX_CONTEXT);
}

/** GitHub keeps renaming its file wrappers, so fall back to the nearest ancestor holding lines. */
function containerOf(line: HTMLElement): Element | null {
  const known = line.closest('table, .react-code-lines, [data-tagsearch-path], .js-file');
  if (known) return known;

  let node = line.parentElement;
  for (let depth = 0; node && depth < 6; depth++, node = node.parentElement) {
    if (node.querySelectorAll(LINE).length >= 3) return node;
  }
  return null;
}

/* ---------------- DeepWiki link for the repo you're on ---------------- */

const dismissed = new Set<string>();
let chip: HTMLElement | null = null;

export function initRepoWiki(): void {
  if (!isGitHubHost(location.hostname)) return;

  let seen = '';
  const check = (): void => {
    if (location.href === seen) return;
    seen = location.href;
    void showWiki();
  };

  check();
  window.addEventListener('popstate', check);
  // GitHub swaps pages without a load event of its own, so watch the URL instead.
  setInterval(check, 1500);
}

async function showWiki(): Promise<void> {
  chip?.remove();
  chip = null;

  const ref = parseRepo(location.href);
  if (!ref) return;
  const key = `${ref.owner}/${ref.repo}`.toLowerCase();
  if (dismissed.has(key)) return;

  const wiki = await bg('repo:wiki', ref).catch(() => null);
  if (!wiki || wiki.status !== 'indexed') return;

  // The lookup is a round trip; the user may have moved on while it ran.
  const now = parseRepo(location.href);
  if (!now || `${now.owner}/${now.repo}`.toLowerCase() !== key) return;

  const root = createShadowHost('awc-wiki-host', 'right: 12px; bottom: 58px;');
  if (!root) return;

  chip = h(
    'div',
    { class: 'awc-wiki' },
    h(
      'button',
      {
        class: 'awc-wiki-open',
        title: `Open the DeepWiki page for ${key}`,
        onclick: () => bgAction('ui:openTab', { url: wiki.url })
      },
      h('span', { class: 'awc-wiki-label' }, 'DeepWiki ↗'),
      h('span', { class: 'awc-wiki-repo', text: `${ref.owner}/${ref.repo}` })
    ),
    h(
      'button',
      {
        class: 'awc-wiki-x',
        title: 'Hide for this repo',
        onclick: () => {
          dismissed.add(key);
          chip?.remove();
          chip = null;
        }
      },
      '✕'
    )
  );
  root.append(chip);
}
