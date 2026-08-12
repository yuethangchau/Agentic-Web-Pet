import { errorMessage } from '../lib/errors';
import type { Args, MessageType, Response, Result } from '../lib/messages';
import type { Verdict } from '../lib/types';

/** Shared DOM helpers for content-script UI. */

/**
 * Reloading or updating the extension orphans content scripts already on a page:
 * `chrome.runtime.id` goes undefined and every `chrome.*` call throws
 * "Extension context invalidated". Orphans should go quiet, not throw.
 */
function isConnected(): boolean {
  return Boolean(chrome.runtime?.id);
}

type Child = Node | string | number | false | null | undefined;

export type Props<E extends Element> = {
  class?: string;
  text?: string;
  html?: string;
  [key: string]: string | number | boolean | ((event: Event & { currentTarget: E }) => void) | null | undefined;
};

export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Props<HTMLElementTagNameMap[K]> = {},
  ...children: (Child | Child[])[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);

  for (const [key, value] of Object.entries(props)) {
    if (value === null || value === undefined || value === false) continue;
    if (key === 'class') el.className = String(value);
    else if (key === 'html') el.innerHTML = String(value);
    else if (key === 'text') el.textContent = String(value);
    else if (key.startsWith('on') && typeof value === 'function') {
      el.addEventListener(key.slice(2).toLowerCase(), value as EventListener);
    } else {
      el.setAttribute(key, value === true ? '' : String(value));
    }
  }

  for (const child of children.flat()) {
    if (child === null || child === undefined || child === false) continue;
    el.append(child instanceof Node ? child : String(child));
  }
  return el;
}

/** Style-isolated host so page CSS can never break our UI. */
export function createShadowHost(id: string, cssText = ''): ShadowRoot | null {
  const existing = document.getElementById(id);
  if (existing?.shadowRoot) return existing.shadowRoot;
  if (!isConnected()) return null;

  const host = h('div', { id, 'data-awc': 'host' });
  // Inline styles: page CSS cannot reach them and `all: initial` cannot be overridden by our own sheet.
  host.style.cssText = `all: initial; position: fixed; z-index: 2147483646; pointer-events: none; ${cssText}`;

  const root = host.attachShadow({ mode: 'open' });
  root.append(h('link', { rel: 'stylesheet', href: chrome.runtime.getURL('content.css') }));
  (document.body ?? document.documentElement).append(host);
  return root;
}

export async function bg<T extends MessageType>(type: T, ...args: Args<T>): Promise<Result<T>> {
  if (!isConnected()) throw new Error('Extension was reloaded — refresh the page to continue.');
  const res: Response<Result<T>> | undefined = await chrome.runtime.sendMessage({ type, ...args[0] });
  if (!res) throw new Error('Extension worker did not respond.');
  if (!res.ok) throw new Error(res.error);
  return res.data;
}

/** Background call with no UI of its own: report failure instead of discarding it. */
export function bgAction<T extends MessageType>(type: T, ...args: Args<T>): void {
  bg(type, ...args).catch((error: unknown) => toast(errorMessage(error), 'error'));
}

export function toast(message: string, kind: 'info' | 'error' = 'info'): void {
  const root = createShadowHost('awc-toast-host', 'right: 14px; bottom: 60px; z-index: 2147483647;');
  if (!root) return;
  const el = h('div', { class: `awc-toast awc-toast-${kind}`, text: message });
  root.append(el);
  setTimeout(() => el.classList.add('awc-out'), 3200);
  setTimeout(() => el.remove(), 3600);
}

export const VERDICT: Record<Verdict, { icon: string; label: string; cls: string }> = {
  supported: { icon: '✓', label: 'Supported', cls: 'ok' },
  contested: { icon: '≠', label: 'Contested', cls: 'warn' },
  unsupported: { icon: '!', label: 'Unsupported', cls: 'bad' },
  opinion: { icon: '~', label: 'Opinion', cls: 'muted' }
};
