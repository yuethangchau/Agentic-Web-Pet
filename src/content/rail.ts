import { errorMessage } from '../lib/errors';
import { extractPage } from '../lib/extract';
import { REWRITE_MODES } from '../lib/prompts';
import type { Analysis, Claim, Verdict } from '../lib/types';
import { REWRITE_MODE_IDS, VERDICTS } from '../lib/types';
import { apiView, stopApiPolling } from './api';
import { applyInline, clearInline } from './inline';
import { renderLineage } from './lineage';
import { applyRewrite, isRewritten, restoreOriginal } from './rewrite';
import { bg, bgAction, createShadowHost, h, toast, VERDICT } from './ui';

type Tab = 'facts' | 'tailor' | 'tools' | 'api';

interface RailState {
  tab: Tab;
  analysis: Analysis | null;
  error: string;
  busy: boolean;
}

const state: RailState = { tab: 'facts', analysis: null, error: '', busy: false };

let panel: HTMLElement | null = null;

const page = () => extractPage(document, 12000);

export function ensureRail(): HTMLElement | null {
  if (panel) return panel;

  const root = createShadowHost('awc-rail-host', 'top: 0; right: 0; height: 100%;');
  if (!root) return null;

  panel = h('aside', { class: 'awc-rail' });
  const launcher = h(
    'button',
    {
      class: 'awc-launcher',
      title: 'Agentic Web Companion (Alt+Shift+A)',
      onclick: () => toggleRail()
    },
    '◈'
  );

  root.append(launcher, panel);
  render();
  return panel;
}

export function toggleRail(force?: boolean): void {
  const rail = ensureRail();
  if (!rail) return;
  const open = force ?? !rail.classList.contains('open');
  rail.classList.toggle('open', open);
  if (!open) stopApiPolling();
  if (open && state.tab === 'facts' && !state.analysis && !state.busy) void analyze();
}

export function openRail(tab?: Tab): void {
  if (tab) state.tab = tab;
  toggleRail(true);
  render();
}

async function analyze(force = false): Promise<void> {
  state.busy = true;
  state.error = '';
  render();

  try {
    const analysis = await bg('page:analyze', { page: page(), force });
    state.analysis = analysis;
    const settings = await bg('settings:get');
    if (settings.inlineBadges) applyInline(analysis.claims, focusClaim);
  } catch (error) {
    state.error = errorMessage(error);
  } finally {
    state.busy = false;
    render();
  }
}

function focusClaim(index: number): void {
  openRail('facts');
  const card = panel?.querySelector(`[data-claim="${index}"]`);
  if (!card) return;
  card.scrollIntoView({ block: 'center', behavior: 'smooth' });
  card.classList.add('flash');
  setTimeout(() => card.classList.remove('flash'), 1200);
}

/* ---------------- rendering ---------------- */

function render(): void {
  if (!panel) return;
  panel.replaceChildren(header(), tabs(), h('div', { class: 'awc-body' }, body()));
}

function header(): HTMLElement {
  return h(
    'div',
    { class: 'awc-head' },
    h('div', { class: 'awc-title' }, 'Agentic Companion'),
    h('button', { class: 'awc-icon', title: 'Open dashboard', onclick: () => bgAction('ui:openPanel') }, '▤'),
    h('button', { class: 'awc-icon', title: 'Close', onclick: () => toggleRail(false) }, '✕')
  );
}

function tabs(): HTMLElement {
  const items: [Tab, string][] = [
    ['facts', 'Facts'],
    ['tailor', 'Tailor'],
    ['api', 'API'],
    ['tools', 'Tools']
  ];
  return h(
    'div',
    { class: 'awc-tabs' },
    items.map(([id, label]) =>
      h(
        'button',
        {
          class: `awc-tab${state.tab === id ? ' active' : ''}`,
          onclick: () => {
            state.tab = id;
            render();
          }
        },
        label
      )
    )
  );
}

function body(): HTMLElement {
  // The API tab polls while recording; never leave that running behind another tab.
  if (state.tab !== 'api') stopApiPolling();
  if (state.tab === 'facts') return factsView();
  if (state.tab === 'tailor') return tailorView();
  if (state.tab === 'api') return apiView(render);
  return toolsView();
}

function factsView(): HTMLElement {
  if (state.busy) return h('div', { class: 'awc-loading' }, 'Reading the page and checking claims…');

  if (state.error) {
    return h(
      'div',
      { class: 'awc-empty' },
      h('p', { text: state.error }),
      h('button', { class: 'awc-btn', onclick: () => void analyze(true) }, 'Retry')
    );
  }

  const analysis = state.analysis;
  if (!analysis) {
    return h(
      'div',
      { class: 'awc-empty' },
      h('p', { text: 'No analysis yet for this page.' }),
      h('button', { class: 'awc-btn primary', onclick: () => void analyze() }, 'Check this page')
    );
  }

  const counts: Partial<Record<Verdict, number>> = {};
  for (const claim of analysis.claims) counts[claim.verdict] = (counts[claim.verdict] ?? 0) + 1;

  return h(
    'div',
    {},
    h('p', { class: 'awc-summary', text: analysis.summary }),
    h(
      'div',
      { class: 'awc-chips' },
      VERDICTS.map((key) => {
        const count = counts[key];
        if (!count) return null;
        const { icon, label, cls } = VERDICT[key];
        return h('span', { class: `awc-chip awc-${cls}` }, `${icon} ${count} ${label.toLowerCase()}`);
      })
    ),
    h('div', { class: 'awc-claims' }, analysis.claims.map(claimCard)),
    analysis.lineage.length
      ? h('div', { class: 'awc-section' }, h('h4', {}, 'Source lineage'), renderLineage(analysis))
      : null,
    h(
      'div',
      { class: 'awc-row' },
      h('button', { class: 'awc-btn', onclick: () => void analyze(true) }, 'Re-check'),
      h(
        'button',
        {
          class: 'awc-btn',
          onclick: () => {
            clearInline();
            toast('Inline badges cleared');
          }
        },
        'Clear highlights'
      )
    )
  );
}

function claimCard(claim: Claim, index: number): HTMLElement {
  const verdict = VERDICT[claim.verdict];
  return h(
    'div',
    { class: `awc-card awc-${verdict.cls}`, 'data-claim': index },
    h(
      'div',
      { class: 'awc-card-head' },
      h('span', { class: `awc-badge-inline awc-${verdict.cls}` }, `${verdict.icon} ${verdict.label}`),
      h('span', { class: 'awc-conf' }, `${Math.round(claim.confidence * 100)}%`)
    ),
    h('div', { class: 'awc-claim', text: claim.claim }),
    claim.why ? h('div', { class: 'awc-why', text: claim.why }) : null,
    claim.sources.length
      ? h(
          'ul',
          { class: 'awc-sources' },
          claim.sources.map((source) =>
            h(
              'li',
              {},
              source.url
                ? h('a', { href: source.url, target: '_blank', rel: 'noopener', text: source.title })
                : h('span', { text: source.title }),
              h('span', { class: 'awc-kind', text: ` ${source.kind}` })
            )
          )
        )
      : null
  );
}

function tailorView(): HTMLElement {
  return h(
    'div',
    {},
    h('p', { class: 'awc-hint' }, 'Rewrite this page in place. Your original is kept and restorable.'),
    h(
      'div',
      { class: 'awc-modes' },
      REWRITE_MODE_IDS.map((mode) => {
        const { label } = REWRITE_MODES[mode];
        return h(
          'button',
          {
            class: 'awc-btn block',
            onclick: async (event) => {
              const button = event.currentTarget;
              button.disabled = true;
              button.textContent = 'Rewriting…';
              try {
                applyRewrite(await bg('page:rewrite', { page: page(), mode }));
                toast(`Applied: ${label}`);
              } catch (error) {
                toast(errorMessage(error), 'error');
              } finally {
                button.disabled = false;
                button.textContent = label;
                render();
              }
            }
          },
          label
        );
      })
    ),
    isRewritten()
      ? h(
          'button',
          {
            class: 'awc-btn primary block',
            onclick: () => {
              restoreOriginal();
              render();
              toast('Original restored');
            }
          },
          'Restore original page'
        )
      : null
  );
}

function toolsView(): HTMLElement {
  return h(
    'div',
    {},
    h(
      'button',
      {
        class: 'awc-btn block',
        onclick: async (event) => {
          const button = event.currentTarget;
          button.disabled = true;
          try {
            const { docs } = await bg('graph:add', { page: page() });
            toast(`Added to research graph (${docs.length} sources)`);
          } catch (error) {
            toast(errorMessage(error), 'error');
          } finally {
            button.disabled = false;
          }
        }
      },
      'Add page to research graph'
    ),
    h(
      'button',
      { class: 'awc-btn block', onclick: () => void promptMonitor(location.href, document.title) },
      'Monitor this page…'
    ),
    h('button', { class: 'awc-btn block', onclick: () => bgAction('ui:openPanel') }, 'Open dashboard'),
    h(
      'p',
      { class: 'awc-hint' },
      'Tip: select text anywhere to cross-reference it with GitHub, Jira, Notion or Figma.'
    )
  );
}

export async function promptMonitor(url: string, title: string): Promise<void> {
  const condition = window.prompt(
    'What should trigger an alert?',
    'Alert me when the price drops or it is back in stock, but only if shipping is under 3 days.'
  );
  if (!condition) return;

  try {
    await bg('monitors:add', { url, title, condition, intervalMinutes: 60 });
    toast('Monitor created — checks run hourly in the background');
  } catch (error) {
    toast(errorMessage(error), 'error');
  }
}
