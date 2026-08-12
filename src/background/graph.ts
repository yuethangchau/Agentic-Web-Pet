import { asArray, asEnum, asNumber, asString } from '../lib/coerce';
import { askJSON } from '../lib/llm';
import { SYNTHESIS } from '../lib/prompts';
import { localGet, localSet } from '../lib/store';
import { CONCEPT_RELATIONS, type GraphDoc, type Synthesis } from '../lib/types';

const DOCS_KEY = 'graph:docs';
const SYNTH_KEY = 'graph:synthesis';
const MAX_DOCS = 12;

export async function getDocs(): Promise<GraphDoc[]> {
  return asArray<Partial<GraphDoc>>(await localGet(DOCS_KEY, [])).map((doc) => ({
    url: asString(doc.url),
    title: asString(doc.title),
    site: asString(doc.site),
    summary: asString(doc.summary),
    points: asArray<unknown>(doc.points).map(asString),
    topics: asArray<unknown>(doc.topics).map(asString),
    at: asNumber(doc.at)
  }));
}

/** Record (or refresh) what a tab is about. Keyed by URL, capped to MAX_DOCS. */
export async function recordDoc(doc: Omit<GraphDoc, 'at'>): Promise<number> {
  const docs = await getDocs();
  const next = docs.filter((d) => d.url !== doc.url);
  next.unshift({ ...doc, at: Date.now() });
  await localSet(DOCS_KEY, next.slice(0, MAX_DOCS));
  return next.length;
}

export async function removeDoc(url: string): Promise<void> {
  const docs = await getDocs();
  await localSet(
    DOCS_KEY,
    docs.filter((d) => d.url !== url)
  );
}

export async function clearGraph(): Promise<void> {
  await localSet(DOCS_KEY, []);
  await localSet(SYNTH_KEY, null);
}

/**
 * The model may omit or mistype any nested field, and older versions stored
 * synthesis records unvalidated. The side panel renders this without guards,
 * so everything is coerced here on both read and write.
 */
function toSynthesis(raw: Partial<Synthesis>): Synthesis {
  return {
    topic: asString(raw.topic),
    concepts: asArray<Record<string, unknown>>(raw.concepts)
      .map((concept) => ({
        id: asString(concept.id),
        label: asString(concept.label),
        sources: asArray<unknown>(concept.sources).map((n) => asNumber(n))
      }))
      .filter((concept) => concept.id),
    edges: asArray<Record<string, unknown>>(raw.edges)
      .map((edge) => ({
        from: asString(edge.from),
        to: asString(edge.to),
        relation: asEnum(CONCEPT_RELATIONS, edge.relation)
      }))
      .filter((edge) => edge.from && edge.to),
    contradictions: asArray<Record<string, unknown>>(raw.contradictions).map((contradiction) => ({
      claim: asString(contradiction.claim),
      positions: asArray<Record<string, unknown>>(contradiction.positions).map((position) => ({
        source: asNumber(position.source),
        stance: asString(position.stance)
      }))
    })),
    matrix: {
      dimensions: asArray<unknown>(raw.matrix?.dimensions).map(asString),
      rows: asArray<Record<string, unknown>>(raw.matrix?.rows).map((row) => ({
        source: asNumber(row.source),
        title: asString(row.title),
        cells: asArray<unknown>(row.cells).map(asString)
      }))
    },
    gaps: asArray<unknown>(raw.gaps).map(asString),
    sources: asArray<Record<string, unknown>>(raw.sources).map((source) => ({
      n: asNumber(source.n),
      title: asString(source.title),
      url: asString(source.url),
      site: asString(source.site)
    })),
    at: asNumber(raw.at)
  };
}

export async function getSynthesis(): Promise<Synthesis | null> {
  const stored = await localGet<Partial<Synthesis> | null>(SYNTH_KEY, null);
  return stored ? toSynthesis(stored) : null;
}

export async function synthesize(): Promise<Synthesis> {
  const docs = await getDocs();
  if (docs.length < 2) throw new Error('Add at least 2 pages to the research graph first.');

  const data = await askJSON<Partial<Synthesis>>({
    system: SYNTHESIS.system,
    user: SYNTHESIS.user(docs)
  });

  const result = toSynthesis({
    ...data,
    sources: docs.map((doc, i) => ({ n: i + 1, title: doc.title, url: doc.url, site: doc.site })),
    at: Date.now()
  });
  await localSet(SYNTH_KEY, result);
  return result;
}
