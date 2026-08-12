import { errorMessage } from '../lib/errors';
import { markdownToHtml } from '../lib/markdown';
import type { Bridge, CodeExplanation, CodeSnippet } from '../lib/types';
import { readCodeSelection } from './code';
import { bg, bgAction, createShadowHost, h, toast } from './ui';

let bar: HTMLElement | null = null;
let panel: HTMLElement | null = null;
let currentSelection = '';
let pointer = { x: 0, y: 0 };

function ensure(): HTMLElement | null {
  if (bar) return bar;
  const root = createShadowHost('awc-sel-host', 'position: absolute; top: 0; left: 0; z-index: 2147483647;');
  if (!root) return null;
  bar = h('div', { class: 'awc-selbar' });
  root.append(bar);
  return bar;
}

function hide(): void {
  bar?.classList.remove('open');
  panel?.remove();
  panel = null;
}

function position(rect: DOMRect): void {
  const host = document.getElementById('awc-sel-host');
  if (!host) return;
  const top = window.scrollY + rect.top - 44;
  const left = window.scrollX + rect.left;
  host.style.transform = `translate(${Math.max(8, left)}px, ${Math.max(8, top)}px)`;
}

/** A selection inside a textarea has no range, so anchor the bar to the pointer instead. */
function selectionRect(selection: Selection | null): DOMRect {
  const rect = selection?.rangeCount ? selection.getRangeAt(0).getBoundingClientRect() : null;
  return rect && (rect.width || rect.height) ? rect : new DOMRect(pointer.x, pointer.y, 0, 0);
}

export function initSelectionBar(): void {
  document.addEventListener('mouseup', (event) => {
    pointer = { x: event.clientX, y: event.clientY };
    onSelectionChanged();
  });
  document.addEventListener('keyup', (event) => {
    if (event.key === 'Escape') hide();
    else if (event.shiftKey || event.ctrlKey) onSelectionChanged();
  });
  document.addEventListener('mousedown', (event) => {
    if (!(event.target instanceof Element) || !event.target.closest('#awc-sel-host')) hide();
  });
  document.addEventListener('scroll', hide, { passive: true });
}

function onSelectionChanged(): void {
  setTimeout(() => {
    const selection = window.getSelection();
    const snippet = readCodeSelection();
    const text = (selection?.toString().trim() || snippet?.code.trim()) ?? '';
    if (text.length < 8) return hide();
    if (selection?.anchorNode?.parentElement?.closest('[data-awc]')) return;

    currentSelection = text;
    const selbar = ensure();
    if (!selbar) return;

    position(selectionRect(selection));

    const buttons: HTMLElement[] = [];
    if (snippet) {
      buttons.push(
        h(
          'button',
          { class: 'awc-selbtn', title: 'Explain this code', onclick: () => void explainCode(snippet) },
          '‹› Explain code'
        )
      );
    }
    buttons.push(
      h(
        'button',
        { class: 'awc-selbtn', title: 'Cross-reference with your tools', onclick: () => void runBridge() },
        '⇄ Cross-reference'
      )
    );
    if (!snippet) {
      buttons.push(
        h(
          'button',
          { class: 'awc-selbtn', title: 'Explain this selection', onclick: () => void explain() },
          '✎ Explain'
        )
      );
    }
    buttons.push(h('button', { class: 'awc-selbtn ghost', title: 'Dismiss', onclick: hide }, '✕'));

    selbar.replaceChildren(...buttons);
    selbar.classList.add('open');
  }, 0);
}

export async function runBridge(selectionOverride?: string): Promise<void> {
  const selection = selectionOverride || currentSelection;
  if (!selection) return;

  if (selectionOverride) {
    currentSelection = selectionOverride;
    const active = window.getSelection();
    position(selectionRect(active));
    ensure()?.classList.add('open');
  }

  showPanel(h('div', { class: 'awc-loading' }, 'Finding matches in your tools…'));
  try {
    const data = await bg('selection:bridge', {
      selection,
      context: { title: document.title, url: location.href }
    });
    showPanel(bridgeResult(data, selection));
  } catch (error) {
    showPanel(h('div', { class: 'awc-empty' }, errorMessage(error)));
  }
}

async function explain(): Promise<void> {
  showPanel(h('div', { class: 'awc-loading' }, 'Thinking…'));
  try {
    const result = await bg('page:rewrite', {
      page: { title: document.title, url: location.href, site: location.hostname, text: currentSelection },
      mode: 'developer'
    });
    showPanel(
      h('div', { class: 'awc-selpanel-body awc-md', html: markdownToHtml(result.markdown) })
    );
  } catch (error) {
    showPanel(h('div', { class: 'awc-empty' }, errorMessage(error)));
  }
}

async function explainCode(snippet: CodeSnippet): Promise<void> {
  showPanel(h('div', { class: 'awc-loading' }, 'Reading the code…'));
  try {
    showPanel(codeResult(await bg('code:explain', { snippet }), snippet));
  } catch (error) {
    showPanel(h('div', { class: 'awc-empty' }, errorMessage(error)));
  }
}

function codeResult(data: CodeExplanation, snippet: CodeSnippet): HTMLElement {
  const where =
    [snippet.path, snippet.startLine ? `${snippet.startLine}-${snippet.endLine}` : '']
      .filter(Boolean)
      .join(':') ||
    snippet.repo ||
    'Selected code';

  return h(
    'div',
    { class: 'awc-selpanel-body' },
    h(
      'div',
      { class: 'awc-code-head' },
      h('span', { class: 'awc-code-where', text: where }),
      snippet.isDiff ? h('span', { class: 'awc-code-tag' }, 'diff') : null
    ),
    h('div', { class: 'awc-intent', text: data.summary }),
    data.steps.length
      ? h('ol', { class: 'awc-code-steps' }, data.steps.map((step) => h('li', { text: step })))
      : null,
    data.notes.length
      ? h(
          'div',
          { class: 'awc-code-notes' },
          h('div', { class: 'awc-code-notes-head' }, 'Worth a look'),
          h('ul', {}, data.notes.map((note) => h('li', { text: note })))
        )
      : null
  );
}

function bridgeResult(data: Bridge, selection: string): HTMLElement {
  return h(
    'div',
    { class: 'awc-selpanel-body' },
    h('div', { class: 'awc-intent', text: data.intent }),
    h(
      'div',
      { class: 'awc-links' },
      data.queries.map((query) =>
        h(
          'button',
          {
            class: 'awc-link',
            title: query.why,
            onclick: () => bgAction('ui:openTab', { url: query.url })
          },
          h('span', { class: 'awc-tool', text: query.tool }),
          h('span', { class: 'awc-query', text: query.query })
        )
      )
    ),
    data.note
      ? h(
          'div',
          { class: 'awc-note' },
          h('div', { class: 'awc-note-text', text: data.note }),
          h(
            'button',
            {
              class: 'awc-btn small',
              onclick: async () => {
                await navigator.clipboard.writeText(
                  `${data.note}\n\nSource: ${location.href}\n> ${selection.slice(0, 400)}`
                );
                toast('Copied ticket-ready note');
              }
            },
            'Copy note'
          )
        )
      : null
  );
}

function showPanel(content: Node): void {
  const selbar = ensure();
  if (!selbar) return;
  if (!panel) {
    panel = h('div', { class: 'awc-selpanel' });
    selbar.after(panel);
  }
  panel.replaceChildren(content);
}
