import { errorMessage } from '../lib/errors';
import type { ConceptEdge, GraphDoc, Matrix, Synthesis } from '../lib/types';
import { bg, h, refresh, svgEl, toast } from './dom';

const REL_COLOR: Record<ConceptEdge['relation'], string> = {
  supports: '#16a34a',
  contradicts: '#dc2626',
  refines: '#2563eb',
  related: '#94a3b8'
};

export async function renderGraph(container: HTMLElement): Promise<void> {
  container.replaceChildren(h('p', { class: 'hint' }, 'Loading…'));
  const [docs, synthesis] = await Promise.all([bg('graph:docs'), bg('graph:synthesis')]);

  container.replaceChildren(
    controls(container, docs),
    sourcesList(container, docs),
    synthesis
      ? synthesisView(synthesis)
      : h('p', { class: 'hint' }, 'No synthesis yet. Add 2+ sources, then run Synthesize.')
  );
}

function controls(container: HTMLElement, docs: GraphDoc[]): HTMLElement {
  return h(
    'div',
    { class: 'row' },
    h(
      'button',
      {
        class: 'btn',
        onclick: async (event) => {
          const button = event.currentTarget;
          button.disabled = true;
          button.textContent = 'Reading tabs…';
          try {
            const { added } = await bg('graph:collectOpenTabs');
            toast(`Captured ${added} tab${added === 1 ? '' : 's'}`);
          } catch (error) {
            toast(errorMessage(error), 'error');
          }
          refresh(renderGraph, container);
        }
      },
      'Capture open tabs'
    ),
    h(
      'button',
      {
        class: 'btn primary',
        disabled: docs.length < 2,
        onclick: async (event) => {
          const button = event.currentTarget;
          button.disabled = true;
          button.textContent = 'Synthesising…';
          try {
            await bg('graph:synthesize');
          } catch (error) {
            toast(errorMessage(error), 'error');
          }
          refresh(renderGraph, container);
        }
      },
      'Synthesize'
    ),
    h(
      'button',
      {
        class: 'btn danger',
        onclick: async () => {
          try {
            await bg('graph:clear');
          } catch (error) {
            toast(errorMessage(error), 'error');
          }
          refresh(renderGraph, container);
        }
      },
      'Clear'
    )
  );
}

function sourcesList(container: HTMLElement, docs: GraphDoc[]): HTMLElement {
  if (!docs.length) {
    return h('p', { class: 'hint' }, 'No sources yet. Use "Capture open tabs", or add pages from the page rail.');
  }
  return h(
    'div',
    {},
    h('h2', {}, `Sources (${docs.length})`),
    docs.map((doc, i) =>
      h(
        'div',
        { class: 'card' },
        h('div', { class: 'title', text: `${i + 1}. ${doc.title}` }),
        h('div', { class: 'sub', text: doc.site }),
        h('p', { class: 'muted', text: doc.summary }),
        h('div', {}, doc.topics.map((topic) => h('span', { class: 'tag', text: topic }))),
        h(
          'div',
          { class: 'foot' },
          h('button', { class: 'btn', onclick: () => void chrome.tabs.create({ url: doc.url }) }, 'Open'),
          h(
            'button',
            {
              class: 'btn danger',
              onclick: async () => {
                try {
                  await bg('graph:remove', { url: doc.url });
                } catch (error) {
                  toast(errorMessage(error), 'error');
                }
                refresh(renderGraph, container);
              }
            },
            'Remove'
          )
        )
      )
    )
  );
}

function synthesisView(synthesis: Synthesis): HTMLElement {
  return h(
    'div',
    {},
    h('h2', {}, 'Topic'),
    h('p', { text: synthesis.topic }),
    synthesis.concepts.length ? h('h2', {}, 'Concept map') : null,
    synthesis.concepts.length ? conceptMap(synthesis) : null,
    synthesis.contradictions.length ? h('h2', {}, 'Contradictions') : null,
    synthesis.contradictions.map((contradiction) =>
      h(
        'div',
        { class: 'card' },
        h('div', { class: 'title', text: contradiction.claim }),
        contradiction.positions.map((position) =>
          h('div', { class: 'muted', text: `[${position.source}] ${position.stance}` })
        )
      )
    ),
    synthesis.matrix.dimensions.length ? h('h2', {}, 'Comparison matrix') : null,
    synthesis.matrix.dimensions.length ? matrix(synthesis.matrix) : null,
    synthesis.gaps.length ? h('h2', {}, 'Open questions') : null,
    synthesis.gaps.length ? h('ul', {}, synthesis.gaps.map((gap) => h('li', { text: gap }))) : null
  );
}

function conceptMap(synthesis: Synthesis): HTMLElement {
  const concepts = synthesis.concepts.slice(0, 10);
  const width = 320;
  const height = 240;
  const cx = width / 2;
  const cy = height / 2;
  const radius = Math.min(width, height) / 2 - 40;

  const positions = new Map<string, { x: number; y: number; label: string; sources: number[] }>();
  concepts.forEach((concept, i) => {
    const angle = (i / concepts.length) * Math.PI * 2 - Math.PI / 2;
    positions.set(concept.id, {
      x: cx + radius * Math.cos(angle),
      y: cy + radius * Math.sin(angle),
      label: concept.label,
      sources: concept.sources
    });
  });

  const svg = svgEl('svg', { class: 'graph', viewBox: `0 0 ${width} ${height}`, height });

  for (const edge of synthesis.edges) {
    const from = positions.get(edge.from);
    const to = positions.get(edge.to);
    if (!from || !to) continue;
    svg.append(
      svgEl('line', {
        x1: from.x,
        y1: from.y,
        x2: to.x,
        y2: to.y,
        stroke: REL_COLOR[edge.relation] || REL_COLOR.related,
        'stroke-width': edge.relation === 'contradicts' ? 2 : 1,
        'stroke-dasharray': edge.relation === 'contradicts' ? '4 3' : ''
      })
    );
  }

  for (const { x, y, label, sources } of positions.values()) {
    svg.append(svgEl('circle', { cx: x, cy: y, r: 5, fill: '#2563eb' }));
    const anchor = x < cx - 5 ? 'end' : x > cx + 5 ? 'start' : 'middle';
    const dx = anchor === 'end' ? -8 : anchor === 'start' ? 8 : 0;
    svg.append(
      svgEl(
        'text',
        { x: x + dx, y: y + 3, 'text-anchor': anchor },
        `${label}${sources.length ? ` [${sources.join(',')}]` : ''}`
      )
    );
  }

  const legend = h(
    'div',
    {},
    Object.entries(REL_COLOR).map(([relation, color]) =>
      h('span', { class: 'tag', style: `border-color:${color};color:${color}`, text: relation })
    )
  );
  return h('div', {}, svg, legend);
}

function matrix(m: Matrix): HTMLElement {
  const table = h(
    'table',
    {},
    h('thead', {}, h('tr', {}, h('th', {}, 'Source'), m.dimensions.map((d) => h('th', { text: d })))),
    h(
      'tbody',
      {},
      m.rows.map((row) =>
        h(
          'tr',
          {},
          h('th', { text: `[${row.source}] ${row.title}` }),
          m.dimensions.map((_, i) => h('td', { text: row.cells[i] || '—' }))
        )
      )
    )
  );
  return h('div', { class: 'scroll-x' }, table);
}
