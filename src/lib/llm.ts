import { getSettings } from './store';

/**
 * Minimal LLM layer. Two provider shapes cover every free tier worth using:
 *  - gemini  : Google AI Studio free tier (default)
 *  - openai  : any OpenAI-compatible /chat/completions endpoint
 *              (Groq, OpenRouter, Together, Ollama, ...)
 */

const GEMINI_BASE = 'https://generativelanguage.googleapis.com/v1beta';

// Free tiers are rate limited: serialise calls and space them out slightly.
const MIN_GAP_MS = 400;
let chain: Promise<unknown> = Promise.resolve();

function queue<T>(fn: () => Promise<T>): Promise<T> {
  const run = chain.then(fn, fn);
  const gap = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, MIN_GAP_MS));
  chain = run.then(gap, gap);
  return run;
}

export class LLMError extends Error {}

interface ProviderArgs {
  apiKey: string;
  model: string;
  baseUrl: string;
  system?: string;
  user: string;
  json: boolean;
}

/** Turn provider HTTP errors into something a user can act on. */
function explain(status: number, model: string, body: string): string {
  const detail = body.replace(/\s+/g, ' ').slice(0, 200);
  if (status === 429) {
    return `Rate limit or daily quota reached for "${model}". Free tiers reset daily — wait, or switch to a higher-throughput model (e.g. gemini-3.5-flash-lite) in Settings. Details: ${detail}`;
  }
  if (status === 404) {
    return `Model "${model}" was not found. It may have been retired — pick a current one in Settings. Details: ${detail}`;
  }
  if (status === 400 && /API key not valid|API_KEY_INVALID/i.test(detail)) {
    return `That API key was rejected. Check it in Settings. Details: ${detail}`;
  }
  if (status === 401 || status === 403) {
    return `Access denied (${status}). Check the API key and that the model is enabled for your account. Details: ${detail}`;
  }
  return `Request failed (${status}): ${detail}`;
}

async function callGemini({ apiKey, model, baseUrl, system, user, json }: ProviderArgs): Promise<string> {
  const root = (baseUrl || GEMINI_BASE).replace(/\/$/, '');
  const url = `${root}/models/${encodeURIComponent(model)}:generateContent`;
  const body = {
    systemInstruction: system ? { parts: [{ text: system }] } : undefined,
    contents: [{ role: 'user', parts: [{ text: user }] }],
    // temperature/top_p/top_k are deprecated from Gemini 3.6 onwards; determinism comes
    // from the system instruction instead. Thinking level is left at the model default.
    generationConfig: {
      maxOutputTokens: 4096,
      ...(json ? { responseMimeType: 'application/json' } : {})
    }
  };
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
    body: JSON.stringify(body)
  });
  if (!res.ok) throw new LLMError(explain(res.status, model, await res.text()));

  const data = (await res.json()) as {
    candidates?: { content?: { parts?: { text?: string }[] } }[];
  };
  const parts = data.candidates?.[0]?.content?.parts ?? [];
  return parts
    .map((part) => part.text ?? '')
    .join('')
    .trim();
}

async function callOpenAI({ apiKey, model, baseUrl, system, user, json }: ProviderArgs): Promise<string> {
  const root = (baseUrl || 'https://api.openai.com/v1').replace(/\/$/, '');
  const res = await fetch(`${root}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`
    },
    body: JSON.stringify({
      model,
      temperature: 0.2,
      messages: [
        ...(system ? [{ role: 'system', content: system }] : []),
        { role: 'user', content: user }
      ],
      ...(json ? { response_format: { type: 'json_object' } } : {})
    })
  });
  if (!res.ok) throw new LLMError(explain(res.status, model, await res.text()));

  const data = (await res.json()) as { choices?: { message?: { content?: string } }[] };
  return (data.choices?.[0]?.message?.content ?? '').trim();
}

export interface AskOptions {
  system?: string;
  user: string;
  json?: boolean;
}

export async function ask({ system, user, json = false }: AskOptions): Promise<string> {
  const settings = await getSettings();
  if (!settings.apiKey) throw new LLMError('No API key set. Open the side panel → Settings.');
  const args: ProviderArgs = {
    apiKey: settings.apiKey,
    model: settings.model,
    baseUrl: settings.baseUrl,
    system,
    user,
    json
  };
  return queue(() => (settings.provider === 'gemini' ? callGemini(args) : callOpenAI(args)));
}

/**
 * Ask for JSON and parse defensively (models love stray prose / code fences).
 * `T` describes the shape we hope for — callers are expected to normalise it.
 */
export async function askJSON<T>({ system, user }: AskOptions): Promise<T> {
  const raw = await ask({
    system: `${system}\n\nRespond with valid JSON only. No prose, no markdown fences.`,
    user,
    json: true
  });
  return parseJSON(raw) as T;
}

export function parseJSON(raw: string): unknown {
  const text = raw
    .replace(/^```(?:json)?/i, '')
    .replace(/```$/, '')
    .trim();
  try {
    return requireObject(JSON.parse(text));
  } catch {
    const start = text.search(/[[{]/);
    const end = Math.max(text.lastIndexOf('}'), text.lastIndexOf(']'));
    if (start !== -1 && end > start) {
      try {
        return requireObject(JSON.parse(text.slice(start, end + 1)));
      } catch {
        /* fall through */
      }
    }
    throw new LLMError('Model did not return usable JSON.');
  }
}

// `JSON.parse('null')` and `JSON.parse('7')` both succeed; callers expect a container.
function requireObject(value: unknown): object {
  if (value === null || typeof value !== 'object') throw new LLMError('Model returned a JSON scalar.');
  return value;
}
