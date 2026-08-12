import { asArray, asEnum, asString } from '../lib/coerce';
import { ask, askJSON } from '../lib/llm';
import { BRIDGE, CLAIMS, REWRITE, REWRITE_MODES, TAB_SUMMARY } from '../lib/prompts';
import { cacheGet, cacheSet, getSettings, hashKey } from '../lib/store';
import type {
  Analysis,
  Bridge,
  BridgeQuery,
  Claim,
  LineageEdge,
  Page,
  PageSummary,
  Rewrite,
  RewriteMode,
  Source,
  Verdict
} from '../lib/types';
import { LINEAGE_RELATIONS, VERDICTS } from '../lib/types';

/** Shapes we hope the model returns; every field is normalised before use. */
interface RawSource extends Partial<Source> {}

interface RawClaim {
  claim?: string;
  quote?: string;
  verdict?: string;
  confidence?: unknown;
  why?: string;
  sources?: RawSource[];
}

const clip = (page: Page): Page => ({ ...page, text: page.text.slice(0, 12000) });

const cacheKey = (prefix: string, page: Page, chars: number): string =>
  hashKey(prefix, `${page.url}|${page.text.slice(0, chars)}`);

export async function analyzeClaims(page: Page, { force = false } = {}): Promise<Analysis> {
  const key = cacheKey('claims', page, 2000);
  if (!force) {
    const hit = await cacheGet<Analysis>(key);
    if (hit) return hit;
  }

  const data = await askJSON<{ summary?: string; claims?: RawClaim[]; lineage?: unknown }>({
    system: CLAIMS.system,
    user: CLAIMS.user(clip(page))
  });

  const result: Analysis = {
    summary: asString(data.summary),
    claims: (data.claims ?? []).map(normalizeClaim).filter((c) => c.claim),
    lineage: normalizeLineage(data.lineage),
    url: page.url,
    at: Date.now()
  };
  await cacheSet(key, result);
  return result;
}

function toVerdict(value: unknown): Verdict {
  return VERDICTS.find((verdict) => verdict === value) ?? 'contested';
}

/** Edge endpoints are matched by name in the rail's lineage view, so they must be strings. */
function normalizeLineage(raw: unknown): LineageEdge[] {
  return asArray<Record<string, unknown>>(raw)
    .map((edge) => ({
      from: asString(edge.from).trim(),
      to: asString(edge.to).trim(),
      relation: asEnum(LINEAGE_RELATIONS, edge.relation)
    }))
    .filter((edge) => edge.from && edge.to);
}

function normalizeClaim(raw: RawClaim): Claim {
  const confidence = Number(raw.confidence);
  return {
    claim: (raw.claim ?? '').trim(),
    quote: (raw.quote ?? '').trim(),
    verdict: toVerdict(raw.verdict),
    confidence: Number.isFinite(confidence) ? Math.min(1, Math.max(0, confidence)) : 0.5,
    why: (raw.why ?? '').trim(),
    sources: (raw.sources ?? [])
      .filter((s) => s.title || s.publisher)
      .map((s) => ({
        title: (s.title ?? s.publisher ?? '').trim(),
        publisher: (s.publisher ?? '').trim(),
        url: /^https?:\/\//.test(s.url ?? '') ? (s.url as string) : '',
        kind: s.kind ?? 'docs'
      }))
  };
}

export async function rewritePage(page: Page, mode: RewriteMode): Promise<Rewrite> {
  const definition = REWRITE_MODES[mode];
  if (!definition) throw new Error(`Unknown rewrite mode: ${mode}`);

  const key = cacheKey(`rw:${mode}`, page, 2000);
  const hit = await cacheGet<Rewrite>(key);
  if (hit) return hit;

  const markdown = await ask({ system: REWRITE.system, user: REWRITE.user(clip(page), mode) });
  const result: Rewrite = { mode, label: definition.label, markdown, at: Date.now() };
  await cacheSet(key, result);
  return result;
}

export async function bridgeSelection(
  selection: string,
  context: { title: string; url: string }
): Promise<Bridge> {
  const data = await askJSON<{
    intent?: string;
    entities?: string[];
    note?: string;
    queries?: { tool?: string; query?: string; why?: string }[];
  }>({
    system: BRIDGE.system,
    user: BRIDGE.user(selection.slice(0, 4000), context)
  });

  const settings = await getSettings();
  const byName = new Map(
    settings.connectors.filter((c) => c.url).map((c) => [c.name.toLowerCase(), c.url])
  );

  const queries: BridgeQuery[] = (data.queries ?? []).map((q) => {
    const query = q.query ?? '';
    const template = byName.get((q.tool ?? '').toLowerCase());
    return {
      tool: q.tool ?? 'Web',
      query,
      why: q.why ?? '',
      url: template
        ? template.replace('{q}', encodeURIComponent(query))
        : `https://duckduckgo.com/?q=${encodeURIComponent(query)}`
    };
  });

  return {
    intent: data.intent ?? '',
    entities: data.entities ?? [],
    note: data.note ?? '',
    queries
  };
}

export async function summarizePage(page: Page): Promise<PageSummary> {
  const key = cacheKey('sum', page, 1500);
  const hit = await cacheGet<PageSummary>(key);
  if (hit) return hit;

  const data = await askJSON<{ summary?: string; points?: unknown[]; topics?: unknown[] }>({
    system: TAB_SUMMARY.system,
    user: TAB_SUMMARY.user(clip(page))
  });

  const result: PageSummary = {
    summary: String(data.summary ?? ''),
    points: (data.points ?? []).map(String).slice(0, 5),
    topics: (data.topics ?? []).map(String).slice(0, 5)
  };
  await cacheSet(key, result, 24 * 60 * 60 * 1000);
  return result;
}
