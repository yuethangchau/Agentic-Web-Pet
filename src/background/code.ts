import { asArray, asString } from '../lib/coerce';
import { deepwikiUrl } from '../lib/github';
import { askJSON } from '../lib/llm';
import { CODE_EXPLAIN } from '../lib/prompts';
import { cacheGet, cacheSet, getSettings, hashKey } from '../lib/store';
import type { CodeExplanation, CodeSnippet, RepoRef, RepoWiki, WikiStatus } from '../lib/types';

/** Reviewing a highlighted snippet, and finding a pre-built wiki for the repo you're on. */

const MAX_CODE = 6000;
const MAX_CONTEXT = 2500;

export async function explainCode(snippet: CodeSnippet): Promise<CodeExplanation> {
  const code = snippet.code.trim().slice(0, MAX_CODE);
  if (!code) throw new Error('Select some code first.');

  const key = hashKey('code', `${snippet.path}|${code}`);
  const hit = await cacheGet<CodeExplanation>(key);
  if (hit) return hit;

  const data = await askJSON<{ summary?: string; steps?: unknown[]; notes?: unknown[] }>({
    system: CODE_EXPLAIN.system,
    user: CODE_EXPLAIN.user({ ...snippet, code, context: snippet.context.slice(0, MAX_CONTEXT) })
  });

  const result: CodeExplanation = {
    summary: asString(data.summary).trim(),
    steps: lines(data.steps, 5),
    notes: lines(data.notes, 3),
    at: Date.now()
  };
  await cacheSet(key, result);
  return result;
}

function lines(raw: unknown, max: number): string[] {
  return asArray<unknown>(raw)
    .map((entry) => asString(entry).trim())
    .filter(Boolean)
    .slice(0, max);
}

/* ---------------- DeepWiki lookup ---------------- */

const DAY = 24 * 60 * 60 * 1000;

export async function repoWiki(ref: RepoRef): Promise<RepoWiki> {
  const url = deepwikiUrl(ref);
  const { deepwiki } = await getSettings();
  if (!deepwiki) return { ...ref, url, status: 'off', at: Date.now() };

  const key = hashKey('wiki', `${ref.owner}/${ref.repo}`.toLowerCase());
  const hit = await cacheGet<RepoWiki>(key);
  if (hit) return hit;

  const result: RepoWiki = { ...ref, url, status: await probe(url), at: Date.now() };
  // An indexed wiki stays indexed; a miss may just mean nobody has run it yet.
  await cacheSet(key, result, result.status === 'indexed' ? 7 * DAY : DAY);
  return result;
}

/**
 * DeepWiki answers 200 either way, so status alone tells us nothing: an indexed repo
 * server-renders its wiki with a "Last indexed" stamp, an unindexed one renders a sign-up
 * page without it. The HTML is only ever pattern-matched here, never parsed or rendered.
 */
async function probe(url: string): Promise<WikiStatus> {
  try {
    const res = await fetch(url, { credentials: 'omit', redirect: 'follow' });
    if (res.status === 404) return 'missing';
    if (!res.ok) return 'unknown';

    const html = (await res.text()).slice(0, 400_000);
    return /last\s+indexed/i.test(html) ? 'indexed' : 'missing';
  } catch {
    return 'unknown';
  }
}
