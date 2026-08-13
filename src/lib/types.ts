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

/** A small, highlighted piece of code plus whatever the page told us about it. */
export interface CodeSnippet {
  code: string;
  language: string;
  path: string;
  repo: string;
  startLine: number;
  endLine: number;
  isDiff: boolean;
  context: string;
  url: string;
}

export interface CodeExplanation {
  summary: string;
  steps: string[];
  notes: string[];
  at: number;
}

export interface RepoRef {
  owner: string;
  repo: string;
}

/** `off` means the lookup is disabled in settings; `unknown` means we couldn't tell. */
export const WIKI_STATUSES = ['indexed', 'missing', 'unknown', 'off'] as const;
export type WikiStatus = (typeof WIKI_STATUSES)[number];

export interface RepoWiki extends RepoRef {
  url: string;
  status: WikiStatus;
  at: number;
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

/* ---- API inspector ---- */

/**
 * The shape of a JSON document: key names and types, never values.
 * `nullable` records that null was also observed in that position.
 */
export type Shape =
  | { t: 'string' | 'number' | 'boolean' | 'null' | 'unknown'; nullable?: boolean }
  | { t: 'array'; of: Shape; nullable?: boolean }
  | { t: 'object'; fields: Record<string, ShapeField>; nullable?: boolean };

export interface ShapeField {
  shape: Shape;
  optional: boolean;
}

export const API_KINDS = ['rest', 'graphql', 'ws'] as const;
export type ApiKind = (typeof API_KINDS)[number];

/**
 * One observed call, as posted by the page-world recorder. Everything here is
 * untrusted until it goes through `coerceSample` — a hostile page can forge it.
 */
export interface ApiSample {
  kind: ApiKind;
  method: string;
  /** Origin + pathname only. The recorder strips the query string before posting. */
  url: string;
  status: number;
  ms: number;
  /** Header *names* only. Values are never captured. */
  headers: string[];
  /** Query parameter *names* only. */
  query: string[];
  request: Shape | null;
  response: Shape | null;
}

/** Every sample of one route, merged. */
export interface ApiEndpoint {
  id: string;
  kind: ApiKind;
  method: string;
  host: string;
  origin: string;
  /** Templated: `/users/{id}/orders`. Query strings are dropped entirely. */
  path: string;
  params: string[];
  query: string[];
  /** Auth-ish header names seen on this route, never their values. */
  auth: string[];
  statuses: number[];
  calls: number;
  ms: number;
  request: Shape | null;
  response: Shape | null;
  at: number;
}

export interface ApiSurface {
  origin: string;
  recording: boolean;
  endpoints: ApiEndpoint[];
}

export const API_FORMATS = ['typescript', 'openapi'] as const;
export type ApiFormat = (typeof API_FORMATS)[number];

export interface ApiExplanation {
  summary: string;
  auth: string;
  flows: string[];
  notes: string[];
  at: number;
}

/* ---- virtual pet ---- */

export const PET_MOODS = ['ecstatic', 'happy', 'content', 'bored', 'sleepy', 'sad', 'sick'] as const;
export type PetMood = (typeof PET_MOODS)[number];

export const PET_SPECIES = ['byte', 'gugu'] as const;
export type PetSpecies = (typeof PET_SPECIES)[number];

/** Earned by where you spend time; the highest one becomes the pet's title. */
export const PET_TRAITS = ['cyber', 'chef', 'wisdom', 'zen'] as const;
export type PetTrait = (typeof PET_TRAITS)[number];

export const SITE_CATEGORIES = [
  'cyber', 'chef', 'news', 'academic', 'learning', 'shopping', 'social', 'neutral'
] as const;
export type SiteCategory = (typeof SITE_CATEGORIES)[number];

export const PET_ACCESSORIES = ['none', 'grad', 'pirate', 'chef', 'visor', 'glasses'] as const;
export type PetAccessory = (typeof PET_ACCESSORIES)[number];

/** How the pet carries tab overload, from a fidget to passing out cold. */
export const PET_STRESS = ['calm', 'anxious', 'panicking', 'fainted'] as const;
export type PetStress = (typeof PET_STRESS)[number];

export const PET_GAMES = ['catch', 'feed', 'copy'] as const;
export type PetGame = (typeof PET_GAMES)[number];

/** Every stat is 0-100 and is derived from browsing habits, never set directly. */
export interface PetVitals {
  health: number;
  energy: number;
  focus: number;
  hygiene: number;
  joy: number;
}

export interface PetHabits {
  tabs: number;
  deadTabs: number;
  focusMinutes: number;
  distractMinutes: number;
  doomscrollMinutes: number;
  tasksDone: number;
  breaks: number;
  plays: number;
}

export interface PetDay {
  day: string;
  health: number;
  focusMinutes: number;
  distractMinutes: number;
  tasksDone: number;
}

export interface PetTask {
  id: string;
  text: string;
  done: boolean;
  at: number;
}

export interface PetState {
  species: PetSpecies;
  name: string;
  vitals: PetVitals;
  habits: PetHabits;
  traits: Record<PetTrait, number>;
  level: number;
  xp: number;
  streak: number;
  day: string;
  updatedAt: number;
  fedAt: number;
  playedAt: number;
  history: PetDay[];
}

export interface PetIssue {
  id: 'tabs' | 'dead' | 'doomscroll' | 'idle' | 'tired' | 'hungry' | 'break';
  text: string;
  severity: 'warn' | 'bad';
}

export interface PetRosterEntry {
  species: PetSpecies;
  name: string;
  level: number;
  health: number;
  mood: PetMood;
  active: boolean;
}

/** What the pet knows about right now: its own state plus the page you are on. */
export interface PetSnapshot extends PetState {
  mood: PetMood;
  says: string;
  issues: PetIssue[];
  title: string;
  stress: PetStress;
  accessory: PetAccessory;
  category: SiteCategory;
  site: string;
  /** Unbroken minutes at the browser, reset by a real break. */
  sessionMinutes: number;
  needsBreak: boolean;
  roster: PetRosterEntry[];
}

export interface Settings {
  provider: 'gemini' | 'openai';
  apiKey: string;
  model: string;
  baseUrl: string;
  ambient: boolean;
  ambientDomains: string[];
  inlineBadges: boolean;
  deepwiki: boolean;
  connectors: Connector[];
  maxChars: number;
  pet: boolean;
  tabBudget: number;
  breakMinutes: number;
  focusSites: string[];
  distractSites: string[];
}
