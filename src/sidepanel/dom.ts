import { errorMessage } from '../lib/errors';
import type { Args, MessageType, Response, Result } from '../lib/messages';

const NS = 'http://www.w3.org/2000/svg';

type Child = Node | string | number | false | null | undefined;

export type Props<E extends Element> = {
  class?: string;
  text?: string;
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

export function svgEl<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | number> = {},
  text?: string
): SVGElementTagNameMap[K] {
  const node = document.createElementNS(NS, tag);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, String(value));
  if (text !== undefined) node.textContent = text;
  return node;
}

/** Elements declared in sidepanel.html — a miss is a build error, not a runtime maybe. */
export function byId(id: string): HTMLElement {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing element #${id}`);
  return el;
}

export async function bg<T extends MessageType>(type: T, ...args: Args<T>): Promise<Result<T>> {
  const res: Response<Result<T>> | undefined = await chrome.runtime.sendMessage({ type, ...args[0] });
  if (!res) throw new Error('No response from the extension worker.');
  if (!res.ok) throw new Error(res.error);
  return res.data;
}

let toastTimer: ReturnType<typeof setTimeout> | undefined;

export function toast(message: string, kind: 'info' | 'error' = 'info'): void {
  const el = byId('toast');
  el.textContent = message;
  el.className = `toast${kind === 'error' ? ' error' : ''}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), 3200);
}

export type View = (container: HTMLElement) => Promise<void>;

/** Render a tab, leaving a retry in place rather than a stuck "Loading…" on failure. */
export function refresh(view: View, container: HTMLElement): void {
  view(container).catch((error: unknown) => {
    container.replaceChildren(
      h('p', { class: 'hint', text: errorMessage(error) }),
      h('button', { class: 'btn', onclick: () => refresh(view, container) }, 'Retry')
    );
  });
}
