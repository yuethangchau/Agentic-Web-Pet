import type { CodeSnippet, GraphDoc, MonitorState, Page, RewriteMode } from './types';

/** Every prompt in one place so behaviour is easy to tune. */

export const CLAIMS = {
  system:
    'You are a rigorous fact-checking analyst. You judge claims using your own knowledge and ' +
    'well-known primary sources. You never invent URLs: only cite sources you are confident exist, ' +
    'and prefer naming the source (journal, org, dataset, spec) over guessing a link.',
  user: (page: Page): string => `Analyse this page and extract its 3-7 most load-bearing factual claims.

For each claim give:
- "claim": the claim in <=20 words
- "quote": a short verbatim snippet from the page that contains the claim (<=120 chars, must appear exactly in the text)
- "verdict": one of "supported" | "contested" | "unsupported" | "opinion"
- "confidence": 0-1
- "why": <=25 words on the evidence
- "sources": array of {"title","publisher","url","kind"} where kind is "paper"|"dataset"|"docs"|"news"|"standard". Use "" for url if unsure.

Also return "lineage": edges describing how the information flows, as
[{"from":"<source or claim title>","to":"<source or claim title>","relation":"cites"|"derives"|"contradicts"|"restates"}]

JSON shape: {"summary":"<=30 words","claims":[...],"lineage":[...]}

TITLE: ${page.title}
URL: ${page.url}
---
${page.text}`
};

export interface RewriteModeDef {
  label: string;
  instruction: string;
}

export const REWRITE_MODES: Record<RewriteMode, RewriteModeDef> = {
  developer: {
    label: "Explain like I'm a developer",
    instruction:
      'Strip all marketing language. Produce concrete technical facts: what it does, protocols, ' +
      'limits, auth model, pricing mechanics. Include a short realistic code snippet in fenced ' +
      'markdown if the page is about an API, SDK or product with an interface.'
  },
  executive: {
    label: 'Executive mode',
    instruction:
      'Re-render as a decision brief: 1-line bottom line, 4-6 bullets of what happened / why it ' +
      'matters, risks, and what to watch. No filler, no narrative colour.'
  },
  eli5: {
    label: 'Explain simply',
    instruction:
      'Rewrite for a smart 12-year-old. Short sentences, concrete analogies, no jargon unless it ' +
      'is defined inline.'
  },
  tldr: {
    label: '60-second read',
    instruction:
      'Compress to something readable in 60 seconds: <=8 bullets, keeping every number, name and ' +
      'date that matters. Drop everything else.'
  }
};

export const REWRITE = {
  system:
    'You rewrite web content in place. You never add facts that are not in the source. ' +
    'You output Markdown (headings, bullets, fenced code). No preamble, no meta commentary.',
  user: (page: Page, mode: RewriteMode): string => `${REWRITE_MODES[mode].instruction}

TITLE: ${page.title}
URL: ${page.url}
---
${page.text}`
};

export const BRIDGE = {
  system:
    'You turn a selected fragment of text into precise, tool-ready search intents for engineering ' +
    'and design tools.',
  user: (selection: string, context: { title: string; url: string }): string =>
    `The user selected this text while reading "${context.title}" (${context.url}).

SELECTION:
"""${selection}"""

Return JSON:
{
  "intent": "<=15 words describing what the user likely wants to find",
  "entities": ["component/service/error/feature names found in the selection"],
  "queries": [
    {"tool":"GitHub"|"Jira"|"Notion"|"Figma"|"Web","query":"a short, high-signal search query","why":"<=12 words"}
  ],
  "note": "a <=40 word summary suitable for pasting into a ticket"
}
Produce 1 query per relevant tool, at most 5.`
};

export const CODE_EXPLAIN = {
  system:
    "You are a senior engineer reading a colleague's pull request. You explain a small piece of " +
    'code precisely and without padding. You only describe what the code in front of you does; ' +
    'when behaviour depends on something outside the snippet, you say so instead of guessing.',
  user: (snippet: CodeSnippet): string => `Explain the SELECTED code.

FILE: ${snippet.path || '(unknown)'}${snippet.repo ? ` — ${snippet.repo}` : ''}
LANGUAGE: ${snippet.language || '(infer from the code)'}
LINES: ${snippet.startLine ? `${snippet.startLine}-${snippet.endLine}` : '(unknown)'}
${snippet.isDiff ? 'This is a diff: "+" lines were added, "-" lines were removed.\n' : ''}
SELECTED:
\`\`\`
${snippet.code}
\`\`\`
${snippet.context ? `\nSURROUNDING LINES (context only — the selection sits inside this window, do not explain the rest):\n\`\`\`\n${snippet.context}\n\`\`\`\n` : ''}
Return JSON:
{
  "summary": "one sentence, <=25 words: what this code does",
  "steps": ["<=18 words each, in execution order, max 5"],
  "notes": ["a bug, edge case or review question worth raising, <=18 words each, max 3"]
}
Return an empty "notes" array if there is nothing worth flagging.`
};

export const MONITOR_CHECK = {
  system:
    'You read raw page text from a retail or listing page, extract the current state, and decide ' +
    "whether the user's watch condition is met. Never guess values that are not stated. Be " +
    'conservative about firing: only report met=true when the condition is clearly satisfied.',
  user: (condition: string, text: string, url: string, previous: MonitorState | null): string =>
    `WATCH CONDITION: ${condition}

PREVIOUS STATE: ${JSON.stringify(previous)}

Return JSON:
{
  "state": {"title":"","price":null,"currency":"","inStock":null,"shippingDays":null,"notes":"<=20 words"},
  "met": true|false,
  "reason": "<=25 words",
  "headline": "<=60 char notification title"
}
Use null in state for anything the page does not state. price must be a number.

URL: ${url}
---
${text}`
};

export const SYNTHESIS = {
  system:
    'You synthesise multiple sources a user is reading across browser tabs. You surface real ' +
    'disagreements, not stylistic differences.',
  user: (docs: GraphDoc[]): string => `Here are summaries of pages currently open in the user's browser.

${docs
  .map((d, i) => `[${i + 1}] ${d.title} (${d.site})\n${d.summary}\nKey points: ${d.points.join(' | ')}`)
  .join('\n\n')}

Return JSON:
{
  "topic": "<=8 words",
  "concepts": [{"id":"kebab-case","label":"","sources":[1,2]}],
  "edges": [{"from":"concept-id","to":"concept-id","relation":"supports"|"contradicts"|"refines"|"related"}],
  "contradictions": [{"claim":"","positions":[{"source":1,"stance":"<=20 words"}]}],
  "matrix": {"dimensions":["..."],"rows":[{"source":1,"title":"","cells":["..."]}]},
  "gaps": ["what none of the sources answer"]
}
Cells align to dimensions. Keep it tight: <=8 concepts, <=6 dimensions.`
};

export const TAB_SUMMARY = {
  system: 'You produce dense, factual summaries of web pages for later cross-referencing.',
  user: (page: Page): string => `Summarise this page.

Return JSON: {"summary":"<=40 words","points":["<=15 words each, max 5"],"topics":["1-3 word tags, max 5"]}

TITLE: ${page.title}
URL: ${page.url}
---
${page.text}`
};

export const API_EXPLAIN = {
  system:
    'You are a protocol analyst reading a reconstructed API surface. You were given route ' +
    'names, key names and types only — never any values — so you describe structure and ' +
    'intent, and you say "unclear from the traffic" rather than inventing behaviour.',
  user: (host: string, outline: string): string => `Explain how this private API works.

Return JSON:
{
  "summary": "<=40 words: what this API is for and how it is organised",
  "auth": "<=30 words on how requests appear to be authenticated, from header names alone; say 'no auth headers observed' if none",
  "flows": ["<=20 words each: a sequence of calls that plausibly belongs together, max 5"],
  "notes": ["<=20 words each: a pagination scheme, an id convention, an inconsistency worth knowing, max 4"]
}

HOST: ${host}
OBSERVED ROUTES (names and types only):
${outline}`
};

