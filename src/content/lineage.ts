import type { Analysis, LineageEdge } from '../lib/types';
import { VERDICT } from './ui';

const NS = 'http://www.w3.org/2000/svg';

function svgEl<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | number> = {},
  text?: string
): SVGElementTagNameMap[K] {
  const node = document.createElementNS(NS, tag);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, String(value));
  if (text !== undefined) node.textContent = text;
  return node;
}

const norm = (value: string | undefined): string =>
  (value ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

const trim = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

const REL_COLOR: Record<LineageEdge['relation'], string> = {
  cites: '#7c8aa5',
  derives: '#3b82f6',
  restates: '#94a3b8',
  contradicts: '#ef4444'
};

interface LineageNode {
  x: number;
  y: number;
  side: 'left' | 'right';
}

/**
 * Two-column lineage map: sources on the left, claims on the right,
 * with edges from the model's lineage array drawn between them.
 */
export function renderLineage(analysis: Analysis): HTMLElement {
  const { claims } = analysis;

  const sources: { title: string; key: string }[] = [];
  const seen = new Set<string>();
  for (const claim of claims) {
    for (const source of claim.sources) {
      const key = norm(source.title);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      sources.push({ title: source.title, key });
    }
  }

  const rowH = 34;
  const width = 320;
  const height = Math.max(sources.length, claims.length) * rowH + 24;
  const svg = svgEl('svg', {
    class: 'awc-lineage',
    viewBox: `0 0 ${width} ${height}`,
    width: '100%',
    height
  });

  const nodes = new Map<string, LineageNode>();

  sources.forEach((source, i) => {
    const y = 20 + i * rowH;
    nodes.set(source.key, { x: 14, y, side: 'left' });
    svg.append(svgEl('circle', { cx: 14, cy: y, r: 5, fill: '#64748b' }));
    svg.append(svgEl('text', { x: 24, y: y + 4, class: 'awc-lg-text' }, trim(source.title, 30)));
  });

  claims.forEach((claim, i) => {
    const y = 20 + i * rowH;
    const verdict = VERDICT[claim.verdict];
    nodes.set(norm(claim.claim), { x: width - 14, y, side: 'right' });
    svg.append(
      svgEl('circle', { cx: width - 14, cy: y, r: 5, class: `awc-lg-dot awc-${verdict.cls}` })
    );
    svg.append(
      svgEl(
        'text',
        { x: width - 24, y: y + 4, class: 'awc-lg-text', 'text-anchor': 'end' },
        trim(claim.claim, 30)
      )
    );
  });

  const find = (name: string): LineageNode | null => {
    const needle = norm(name);
    if (!needle) return null;
    const exact = nodes.get(needle);
    if (exact) return exact;
    for (const [key, node] of nodes) {
      if (key.includes(needle) || needle.includes(key)) return node;
    }
    return null;
  };

  for (const edge of analysis.lineage) {
    const from = find(edge.from);
    const to = find(edge.to);
    if (!from || !to || from === to) continue;

    const [left, right] = from.side === 'left' ? [from, to] : [to, from];
    const mid = (left.x + right.x) / 2;
    svg.insertBefore(
      svgEl('path', {
        d: `M ${left.x} ${left.y} C ${mid} ${left.y}, ${mid} ${right.y}, ${right.x} ${right.y}`,
        fill: 'none',
        stroke: REL_COLOR[edge.relation] || '#94a3b8',
        'stroke-width': edge.relation === 'contradicts' ? 2 : 1.2,
        'stroke-dasharray': edge.relation === 'contradicts' ? '4 3' : ''
      }),
      svg.firstChild
    );
  }

  const wrap = document.createElement('div');
  wrap.className = 'awc-lineage-wrap';
  wrap.append(svg);

  if (!sources.length) {
    const note = document.createElement('p');
    note.className = 'awc-hint';
    note.textContent = 'No named sources were identified for this page.';
    wrap.append(note);
  }
  return wrap;
}
