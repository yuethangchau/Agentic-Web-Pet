import type { Claim } from '../lib/types';
import { VERDICT } from './ui';

interface TextMatch {
  node: Text;
  start: number;
  end: number;
}

/**
 * Collapse whitespace for comparison, keeping a map from each normalised
 * character back to its offset in the original string.
 */
function normalizeWithMap(text: string): { text: string; map: number[] } {
  let out = '';
  const map: number[] = [];
  let pendingSpace = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (/\s/.test(ch)) {
      pendingSpace = out.length > 0;
      continue;
    }
    if (pendingSpace) {
      out += ' ';
      map.push(i);
      pendingSpace = false;
    }
    out += ch.toLowerCase();
    map.push(i);
  }
  return { text: out, map };
}

function collectTextNodes(): Text[] {
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      if (!node.nodeValue || node.nodeValue.trim().length < 12) return NodeFilter.FILTER_REJECT;
      const parent = node.parentElement;
      if (!parent || parent.closest('[data-awc], script, style, textarea, input, code, pre')) {
        return NodeFilter.FILTER_REJECT;
      }
      return NodeFilter.FILTER_ACCEPT;
    }
  });

  const nodes: Text[] = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) nodes.push(node as Text);
  return nodes;
}

/**
 * Locate the text node containing `needle` and return the range to wrap.
 * Models normalise whitespace in the quotes they return, so matching has to be
 * whitespace-insensitive; long quotes also often straddle inline elements, so we
 * fall back to progressively shorter prefixes.
 */
function findTextMatch(needle: string): TextMatch | null {
  const wanted = normalizeWithMap(needle.trim()).text;
  if (wanted.length < 12) return null;

  const entries = collectTextNodes().map((node) => ({ node, ...normalizeWithMap(node.data) }));

  for (const length of [wanted.length, 60, 40, 24]) {
    if (length > wanted.length) continue;
    const probe = wanted.slice(0, length);
    if (probe.length < 12) break;

    for (const entry of entries) {
      const at = entry.text.indexOf(probe);
      if (at === -1) continue;
      const start = entry.map[at];
      const endChar = entry.map[at + probe.length - 1];
      if (start === undefined || endChar === undefined) continue;
      return { node: entry.node, start, end: endChar + 1 };
    }
  }
  return null;
}

export function clearInline(): void {
  document.querySelectorAll('mark.awc-mark').forEach((mark) => {
    const parent = mark.parentNode;
    if (!parent) return;
    while (mark.firstChild) parent.insertBefore(mark.firstChild, mark);
    mark.remove();
    parent.normalize();
  });
  document.querySelectorAll('.awc-badge').forEach((badge) => badge.remove());
}

/** Inject inline trust ratings next to the sentences the claims came from. */
export function applyInline(claims: Claim[], onSelect?: (index: number) => void): number {
  clearInline();
  let placed = 0;

  claims.forEach((claim, index) => {
    if (!claim.quote) return;
    const match = findTextMatch(claim.quote);
    if (!match) return;

    const range = document.createRange();
    range.setStart(match.node, match.start);
    range.setEnd(match.node, Math.min(match.end, match.node.data.length));

    const verdict = VERDICT[claim.verdict];
    const mark = document.createElement('mark');
    mark.className = `awc-mark awc-${verdict.cls}`;
    mark.setAttribute('data-awc', 'mark');
    mark.dataset.awcClaim = String(index);
    try {
      range.surroundContents(mark);
    } catch {
      return; // selection crossed element boundaries
    }

    const sources = claim.sources.length
      ? `\nSources: ${claim.sources.map((s) => s.title).join('; ')}`
      : '';
    const badge = document.createElement('span');
    badge.className = `awc-badge awc-${verdict.cls}`;
    badge.setAttribute('data-awc', 'badge');
    badge.textContent = `${verdict.icon} ${Math.round(claim.confidence * 100)}%`;
    badge.title = `${verdict.label} — ${claim.why}${sources}`;
    badge.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      onSelect?.(index);
    });

    mark.after(badge);
    placed++;
  });

  return placed;
}
