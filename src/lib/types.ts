/** Domain types shared by the background worker, content script and side panel. */

export interface Page {
  title: string;
  url: string;
  site: string;
  text: string;
  truncated?: boolean;
}

export const VERDICTS = ['supported', 'contested', 'unsupported', 'opinion'] as const;
export type Verdict = (typeof VERDICTS)[number];

export const REWRITE_MODE_IDS = ['developer', 'executive', 'eli5', 'tldr'] as const;
export type RewriteMode = (typeof REWRITE_MODE_IDS)[number];

export interface Source {
  title: string;
  publisher: string;
  url: string;
  kind: string;
}

export const LINEAGE_RELATIONS = ['cites', 'derives', 'contradicts', 'restates'] as const;
export type LineageRelation = (typeof LINEAGE_RELATIONS)[number];

export interface LineageEdge {
  from: string;
  to: string;
  relation: LineageRelation;
}

export interface Claim {
  claim: string;
  quote: string;
  verdict: Verdict;
  confidence: number;
  why: string;
  sources: Source[];
}

export interface Analysis {
  summary: string;
  claims: Claim[];
  lineage: LineageEdge[];
  url: string;
  at: number;
}

export interface Rewrite {
  mode: RewriteMode;
  label: string;
  markdown: string;
  at: number;
}

export interface BridgeQuery {
  tool: string;
  query: string;
  why: string;
  url: string;
}

export interface Bridge {
  intent: string;
  entities: string[];
  note: string;
  queries: BridgeQuery[];
}

export interface PageSummary {
  summary: string;
  points: string[];
  topics: string[];
}

export interface GraphDoc extends PageSummary {
  url: string;
  title: string;
  site: string;
  at: number;
}

export interface Concept {
  id: string;
  label: string;
  sources: number[];
}

export const CONCEPT_RELATIONS = ['related', 'supports', 'contradicts', 'refines'] as const;
export type ConceptRelation = (typeof CONCEPT_RELATIONS)[number];

export interface ConceptEdge {
  from: string;
  to: string;
  relation: ConceptRelation;
}

export interface Contradiction {
  claim: string;
  positions: { source: number; stance: string }[];
}

export interface Matrix {
  dimensions: string[];
  rows: { source: number; title: string; cells: string[] }[];
}

export interface Synthesis {
  topic: string;
  concepts: Concept[];
  edges: ConceptEdge[];
  contradictions: Contradiction[];
  matrix: Matrix;
  gaps: string[];
  sources: { n: number; title: string; url: string; site: string }[];
  at: number;
}

export interface MonitorState {
  title?: string;
  price?: number | null;
  currency?: string;
  inStock?: boolean | null;
  shippingDays?: number | null;
  notes?: string;
}

export interface MonitorResult {
  met: boolean;
  reason: string;
  headline: string;
}

export interface Monitor {
  id: string;
  url: string;
  title: string;
  condition: string;
  intervalMinutes: number;
  lastChecked: number;
  lastHash: string;
  lastState: MonitorState | null;
  lastResult: MonitorResult | null;
  skippedChecks: number;
  error: string;
}

export interface NewMonitor {
  url: string;
  title?: string;
  condition?: string;
  intervalMinutes?: number;
}

export interface Connector {
  name: string;
  url: string;
}

export interface Settings {
  provider: 'gemini' | 'openai';
  apiKey: string;
  model: string;
  baseUrl: string;
  ambient: boolean;
  ambientDomains: string[];
  inlineBadges: boolean;
  connectors: Connector[];
  maxChars: number;
}
