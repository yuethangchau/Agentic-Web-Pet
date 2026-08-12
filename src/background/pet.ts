import { asArray, asEnum, asNumber, asString } from '../lib/coerce';
import { CATEGORY_ACCESSORY, CATEGORY_LINES, CATEGORY_TRAIT, TRAIT_TITLE, categorize } from '../lib/sites';
import { getSettings, localGet, localSet } from '../lib/store';
import type {
  PetAccessory,
  PetDay,
  PetHabits,
  PetIssue,
  PetMood,
  PetRosterEntry,
  PetSnapshot,
  PetSpecies,
  PetState,
  PetStress,
  PetTask,
  PetTrait,
  PetVitals,
  Settings,
  SiteCategory
} from '../lib/types';
import { PET_MOODS, PET_SPECIES, PET_TRAITS } from '../lib/types';
import { clearPetIcon, paintPet } from './pet-icon';

/**
 * The pet's vitals are a pure function of browsing habits. Nothing here can be
 * topped up directly — the only way to raise a stat is to change the behaviour
 * that drains it, which is the whole point of the companion.
 *
 * Two pets share one browser. Clutter is environmental so it reaches both, but
 * attention — focus, joy, xp, traits — only ever reaches the active one.
 */

const KEY = 'pet';
const RUNTIME_KEY = 'petRuntime';
const TASKS_KEY = 'petTasks';
const ACTIVE_KEY = 'petActive';

export const PET_ALARM = 'awc-pet';

/** Untouched for this long and a tab is clutter, not context. */
const DEAD_TAB_MS = 8 * 60 * 60 * 1000;
/** Minutes of unbroken time on a distracting site before it counts as doomscrolling. */
const DOOMSCROLL_MINUTES = 12;
/** Minutes away from the browser that count as a genuine break. */
const BREAK_MINUTES = 5;
const MAX_TICK_MINUTES = 6;
/** Mini-games are a treat; past this many a day they stop paying out. */
const MAX_PLAYS_PER_DAY = 6;

type SiteKind = 'focus' | 'distract' | 'neutral' | 'away';

interface PetRuntime {
  lastTick: number;
  kind: SiteKind;
  streak: number;
  /** Unbroken minutes at the browser; a long enough absence zeroes it. */
  session: number;
  away: number;
  category: SiteCategory;
  site: string;
  seen: Record<string, number>;
}

const NEW_RUNTIME: PetRuntime = {
  lastTick: 0, kind: 'neutral', streak: 0, session: 0, away: 0,
  category: 'neutral', site: '', seen: {}
};

const readRuntime = async (): Promise<PetRuntime> => ({
  ...NEW_RUNTIME,
  ...(await localGet<PetRuntime>(RUNTIME_KEY, NEW_RUNTIME))
});

const START_VITALS: PetVitals = { health: 78, energy: 80, focus: 70, hygiene: 90, joy: 72 };

const SPECIES_NAME: Record<PetSpecies, string> = { byte: 'Byte', gugu: 'Gugu' };

function today(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

const clamp = (v: number): number => (v < 0 ? 0 : v > 100 ? 100 : v);

function defaults(species: PetSpecies): PetState {
  return {
    species,
    name: SPECIES_NAME[species],
    vitals: { ...START_VITALS },
    habits: { tabs: 0, deadTabs: 0, focusMinutes: 0, distractMinutes: 0, doomscrollMinutes: 0, tasksDone: 0, breaks: 0, plays: 0 },
    traits: { cyber: 0, chef: 0, wisdom: 0, zen: 0 },
    level: 1,
    xp: 0,
    streak: 0,
    day: today(),
    updatedAt: Date.now(),
    fedAt: 0,
    playedAt: 0,
    history: []
  };
}

export async function activeSpecies(): Promise<PetSpecies> {
  return asEnum(PET_SPECIES, await localGet<string>(ACTIVE_KEY, 'byte'));
}

/** Byte predates the roster, so its old single-pet record becomes `pet:byte`. */
async function legacyByte(): Promise<Partial<PetState>> {
  const legacy = await localGet<Partial<PetState> | null>(KEY, null);
  if (!legacy) return {};
  await localSet(`${KEY}:byte`, legacy);
  await chrome.storage.local.remove(KEY);
  return legacy;
}

export async function getPet(species?: PetSpecies): Promise<PetState> {
  const which = species ?? (await activeSpecies());
  let saved = await localGet<Partial<PetState>>(`${KEY}:${which}`, {});
  if (which === 'byte' && !saved.vitals) saved = await legacyByte();

  const base = defaults(which);
  const vitals = (saved.vitals ?? {}) as Partial<PetVitals>;
  const habits = (saved.habits ?? {}) as Partial<PetHabits>;
  const traits = (saved.traits ?? {}) as Partial<Record<PetTrait, number>>;
  return {
    species: which,
    name: asString(saved.name) || base.name,
    vitals: {
      health: clamp(asNumber(vitals.health, base.vitals.health)),
      energy: clamp(asNumber(vitals.energy, base.vitals.energy)),
      focus: clamp(asNumber(vitals.focus, base.vitals.focus)),
      hygiene: clamp(asNumber(vitals.hygiene, base.vitals.hygiene)),
      joy: clamp(asNumber(vitals.joy, base.vitals.joy))
    },
    habits: {
      tabs: asNumber(habits.tabs),
      deadTabs: asNumber(habits.deadTabs),
      focusMinutes: asNumber(habits.focusMinutes),
      distractMinutes: asNumber(habits.distractMinutes),
      doomscrollMinutes: asNumber(habits.doomscrollMinutes),
      tasksDone: asNumber(habits.tasksDone),
      breaks: asNumber(habits.breaks),
      plays: asNumber(habits.plays)
    },
    traits: Object.fromEntries(
      PET_TRAITS.map((trait) => [trait, Math.max(0, asNumber(traits[trait]))])
    ) as Record<PetTrait, number>,
    level: Math.max(1, asNumber(saved.level, 1)),
    xp: Math.max(0, asNumber(saved.xp)),
    streak: Math.max(0, asNumber(saved.streak)),
    day: asString(saved.day) || base.day,
    updatedAt: asNumber(saved.updatedAt),
    fedAt: asNumber(saved.fedAt),
    playedAt: asNumber(saved.playedAt),
    history: asArray<Partial<PetDay>>(saved.history).map((entry) => ({
      day: asString(entry.day),
      health: asNumber(entry.health),
      focusMinutes: asNumber(entry.focusMinutes),
      distractMinutes: asNumber(entry.distractMinutes),
      tasksDone: asNumber(entry.tasksDone)
    }))
  };
}

async function save(state: PetState): Promise<PetState> {
  state.updatedAt = Date.now();
  await localSet(`${KEY}:${state.species}`, state);
  return state;
}

/* ---------------- habit sampling ---------------- */

function hostOf(url: string | undefined): string {
  if (!url) return '';
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return '';
  }
}

function matches(host: string, sites: string[]): boolean {
  return sites.some((site) => site && (host === site || host.endsWith(`.${site}`)));
}

function classify(host: string, settings: Settings): SiteKind {
  if (!host) return 'neutral';
  if (matches(host, settings.distractSites)) return 'distract';
  if (matches(host, settings.focusSites)) return 'focus';
  return 'neutral';
}

interface Sample {
  kind: SiteKind;
  category: SiteCategory;
  site: string;
  tabs: number;
  deadTabs: number;
}

async function sample(settings: Settings, runtime: PetRuntime, now: number): Promise<Sample> {
  const tabs = await chrome.tabs.query({});
  const seen: Record<string, number> = {};
  let deadTabs = 0;

  for (const tab of tabs) {
    if (tab.id == null) continue;
    const id = String(tab.id);
    // Chrome exposes lastAccessed from 121; older builds fall back to what we observed.
    const accessed = asNumber((tab as { lastAccessed?: number }).lastAccessed, 0);
    const remembered = asNumber(runtime.seen[id], now);
    const last = tab.active ? now : Math.max(accessed, remembered);
    seen[id] = last;
    if (!tab.active && now - last > DEAD_TAB_MS) deadTabs++;
  }
  runtime.seen = seen;

  let kind: SiteKind = 'away';
  let site = '';
  try {
    const window = await chrome.windows.getLastFocused({ populate: false });
    if (window.focused) {
      const [active] = await chrome.tabs.query({ active: true, windowId: window.id });
      site = hostOf(active?.url);
      if (active) kind = classify(site, settings);
    }
  } catch {
    /* no focused window */
  }

  const category = kind === 'away' ? 'neutral' : categorize(site, settings.distractSites);
  return { kind, category, site, tabs: tabs.length, deadTabs };
}

/** Advances vitals by the time elapsed since the previous tick. */
export async function tick(): Promise<PetSnapshot> {
  const settings = await getSettings();
  const state = await rollDay(await getPet());
  if (!settings.pet) return build(state, settings, NEW_RUNTIME, []);

  const now = Date.now();
  const runtime = await readRuntime();
  const minutes = runtime.lastTick ? Math.min(MAX_TICK_MINUTES, (now - runtime.lastTick) / 60000) : 1;
  runtime.lastTick = now;

  const { kind, category, site, tabs, deadTabs } = await sample(settings, runtime, now);
  runtime.streak = kind === runtime.kind ? runtime.streak + minutes : 0;
  runtime.kind = kind;
  runtime.category = category;
  runtime.site = site;

  // Screen-time pacing: only a real absence resets the session clock.
  if (kind === 'away') {
    runtime.away += minutes;
    if (runtime.away >= BREAK_MINUTES) runtime.session = 0;
  } else {
    runtime.away = 0;
    runtime.session += minutes;
  }

  const v = state.vitals;
  const h = state.habits;
  h.tabs = tabs;
  h.deadTabs = deadTabs;

  // Tab clutter is the main energy drain; a tidy window lets the pet recover.
  const over = Math.max(0, tabs - settings.tabBudget);
  v.energy += (over > 0 ? -Math.min(2.2, over * 0.07) : 0.55) * minutes;

  if (kind === 'distract') {
    const doomscrolling = runtime.streak >= DOOMSCROLL_MINUTES;
    h.distractMinutes += minutes;
    if (doomscrolling) h.doomscrollMinutes += minutes;
    v.focus -= (doomscrolling ? 2.1 : 1.1) * minutes;
    v.joy -= (doomscrolling ? 0.5 : 0.15) * minutes;
    v.energy -= 0.25 * minutes;
  } else if (kind === 'focus') {
    h.focusMinutes += minutes;
    v.focus += 0.9 * minutes;
    v.joy += 0.2 * minutes;
    state.xp += 0.5 * minutes;
  } else if (kind === 'neutral') {
    v.focus += (58 - v.focus) * 0.02 * minutes;
  } else {
    // Away from the browser: a chance to breathe, not a penalty.
    v.energy += 0.4 * minutes;
    v.joy += 0.05 * minutes;
  }

  // Where you read shapes what the pet becomes.
  const trait = CATEGORY_TRAIT[category];
  if (trait) state.traits[trait] += minutes;

  v.hygiene += (deadTabs > 0 ? -Math.min(1.6, deadTabs * 0.05) : 0.4) * minutes;
  v.joy -= 0.06 * minutes;

  normalize(state);
  await localSet(RUNTIME_KEY, runtime);
  await restOthers(state.species, { tabs, deadTabs, minutes });

  const snap = build(await save(state), settings, runtime, await roster(state.species));
  await paintPet(snap);
  return snap;
}

/** The pet you are not looking after naps: it recovers slowly but still shares the mess. */
async function restOthers(
  active: PetSpecies,
  env: { tabs: number; deadTabs: number; minutes: number }
): Promise<void> {
  for (const species of PET_SPECIES) {
    if (species === active) continue;
    const state = await rollDay(await getPet(species));
    state.habits.tabs = env.tabs;
    state.habits.deadTabs = env.deadTabs;
    state.vitals.energy += 0.3 * env.minutes;
    state.vitals.hygiene += (env.deadTabs > 0 ? -Math.min(0.8, env.deadTabs * 0.03) : 0.2) * env.minutes;
    // Missing you costs joy, but never enough to make coming back feel hopeless.
    if (state.vitals.joy > 55) state.vitals.joy -= 0.08 * env.minutes;
    normalize(state);
    await save(state);
  }
}

function normalize(state: PetState): void {
  const v = state.vitals;
  v.energy = clamp(v.energy);
  v.focus = clamp(v.focus);
  v.hygiene = clamp(v.hygiene);
  v.joy = clamp(v.joy);
  v.health = clamp(v.focus * 0.32 + v.energy * 0.26 + v.hygiene * 0.2 + v.joy * 0.22);
  state.level = Math.max(1, Math.floor(Math.sqrt(state.xp / 40)) + 1);
}

async function rollDay(state: PetState): Promise<PetState> {
  const day = today();
  if (state.day === day) return state;

  state.history = [
    ...state.history,
    {
      day: state.day,
      health: Math.round(state.vitals.health),
      focusMinutes: Math.round(state.habits.focusMinutes),
      distractMinutes: Math.round(state.habits.distractMinutes),
      tasksDone: state.habits.tasksDone
    }
  ].slice(-14);

  state.streak = state.vitals.health >= 60 ? state.streak + 1 : 0;
  state.habits = {
    ...state.habits,
    focusMinutes: 0,
    distractMinutes: 0,
    doomscrollMinutes: 0,
    tasksDone: 0,
    breaks: 0,
    plays: 0
  };
  state.day = day;
  return save(state);
}

/* ---------------- reading the state ---------------- */

function moodFor(state: PetState): PetMood {
  const { health, energy, focus, hygiene, joy } = state.vitals;
  const hour = new Date().getHours();
  if (health < 30 || hygiene < 25) return 'sick';
  if (joy < 32 || health < 45) return 'sad';
  if (energy < 32 || hour >= 23 || hour < 5) return 'sleepy';
  if (focus < 48) return 'bored';
  if (health >= 86 && joy >= 74) return 'ecstatic';
  if (health >= 68) return 'happy';
  return 'content';
}

function stressFor(tabs: number, budget: number): PetStress {
  if (tabs > budget * 3) return 'fainted';
  if (tabs > budget * 2) return 'panicking';
  if (tabs > budget) return 'anxious';
  return 'calm';
}

function titleFor(state: PetState): string {
  let best: PetTrait = 'zen';
  for (const trait of PET_TRAITS) if (state.traits[trait] > state.traits[best]) best = trait;
  return state.traits[best] >= 30 ? TRAIT_TITLE[best] : 'Fresh Hatchling';
}

const STRESS_TEXT: Record<PetStress, string> = {
  calm: '',
  anxious: 'is fidgeting',
  panicking: 'is pacing and sweating',
  fainted: 'has fainted'
};

function issuesFor(state: PetState, settings: Settings, session: number): PetIssue[] {
  const { habits: h, vitals: v } = state;
  const budget = settings.tabBudget;
  const stress = stressFor(h.tabs, budget);
  const issues: PetIssue[] = [];

  if (stress !== 'calm') {
    issues.push({
      id: 'tabs',
      text: `${h.tabs} tabs open — ${state.name} ${STRESS_TEXT[stress]} (budget ${budget}).`,
      severity: stress === 'anxious' ? 'warn' : 'bad'
    });
  }
  if (h.deadTabs > 0) {
    issues.push({
      id: 'dead',
      text: `${h.deadTabs} tab${h.deadTabs === 1 ? '' : 's'} untouched for 8+ hours.`,
      severity: h.deadTabs > 5 ? 'bad' : 'warn'
    });
  }
  if (settings.breakMinutes > 0 && session >= settings.breakMinutes) {
    issues.push({
      id: 'break',
      text: `${Math.round((session / 60) * 10) / 10}h at the screen without a break.`,
      severity: session >= settings.breakMinutes * 1.5 ? 'bad' : 'warn'
    });
  }
  if (h.doomscrollMinutes >= 5) {
    issues.push({
      id: 'doomscroll',
      text: `${Math.round(h.doomscrollMinutes)} min of unbroken scrolling today.`,
      severity: h.doomscrollMinutes > 40 ? 'bad' : 'warn'
    });
  }
  if (v.focus < 50) {
    issues.push({ id: 'idle', text: 'Focus is slipping — a stretch on a work site helps.', severity: 'warn' });
  }
  if (v.energy < 40) {
    issues.push({ id: 'tired', text: 'Low energy. Closing tabs is the fastest fix.', severity: 'warn' });
  }
  if (Date.now() - state.fedAt > 6 * 60 * 60 * 1000) {
    issues.push({ id: 'hungry', text: 'Hungry — finish a task or run the agent on a page.', severity: 'warn' });
  }
  return issues;
}

const LINES: Record<PetMood, string[]> = {
  ecstatic: ['Look at us go!', 'Best day yet.', 'I could do this forever.'],
  happy: ['Feeling good today.', 'Nice and tidy in here.', 'Ready when you are.'],
  content: ['Comfy. Nothing to report.', 'Ticking along.', 'All quiet.'],
  bored: ['Nothing much happening…', 'Shall we do something?', 'I have counted the tabs. Twice.'],
  sleepy: ['So… many… tabs…', 'Just resting my eyes.', 'Running on fumes.'],
  sad: ['That was a lot of scrolling.', 'I miss finishing things.', 'Rough one, huh.'],
  sick: ['I do not feel great.', 'Something in here has gone stale.', 'Please open a window.']
};

const STRESS_LINES: Record<PetStress, string[]> = {
  calm: [],
  anxious: ['That is a lot of tabs.', 'Getting crowded in here…'],
  panicking: ['TOO MANY TABS. TOO MANY.', 'I cannot see the desk any more!'],
  fainted: ['…', 'x_x']
};

// Rotate by the hour so a line varies day to day without flickering mid-session.
const rotate = (lines: string[]): string => lines[new Date().getHours() % lines.length];

function saysFor(mood: PetMood, stress: PetStress, category: SiteCategory, needsBreak: boolean): string {
  if (stress !== 'calm') return rotate(STRESS_LINES[stress]);
  if (needsBreak) return 'Two hours straight. Stand up, I insist.';
  const flavour = CATEGORY_LINES[category];
  if (flavour && mood !== 'sick' && mood !== 'sad') return rotate(flavour);
  return rotate(LINES[mood]);
}

async function roster(active: PetSpecies): Promise<PetRosterEntry[]> {
  const entries: PetRosterEntry[] = [];
  for (const species of PET_SPECIES) {
    const state = await getPet(species);
    entries.push({
      species,
      name: state.name,
      level: state.level,
      health: Math.round(state.vitals.health),
      mood: moodFor(state),
      active: species === active
    });
  }
  return entries;
}

/** Everything the UI and the toolbar icon need, derived and never stored. */
function build(
  state: PetState,
  settings: Settings,
  runtime: PetRuntime,
  list: PetRosterEntry[]
): PetSnapshot {
  const stress = stressFor(state.habits.tabs, settings.tabBudget);
  const needsBreak = settings.breakMinutes > 0 && runtime.session >= settings.breakMinutes;
  // A drowsy research paper or an overdue break outranks whatever the vitals say.
  const mood: PetMood =
    stress === 'fainted' || needsBreak || runtime.category === 'academic'
      ? 'sleepy'
      : asEnum(PET_MOODS, moodFor(state));

  return {
    ...state,
    mood,
    says: saysFor(mood, stress, runtime.category, needsBreak),
    issues: issuesFor(state, settings, runtime.session),
    title: titleFor(state),
    stress,
    accessory: stress === 'fainted' ? 'none' : (CATEGORY_ACCESSORY[runtime.category] as PetAccessory),
    category: runtime.category,
    site: runtime.site,
    sessionMinutes: Math.round(runtime.session),
    needsBreak,
    roster: list
  };
}

async function present(state: PetState): Promise<PetSnapshot> {
  return build(state, await getSettings(), await readRuntime(), await roster(state.species));
}

/* ---------------- care actions ---------------- */

export async function snapshot(): Promise<PetSnapshot> {
  return present(await rollDay(await getPet()));
}

export async function switchTo(species: PetSpecies): Promise<PetSnapshot> {
  await localSet(ACTIVE_KEY, asEnum(PET_SPECIES, species));
  const snap = await snapshot();
  await paintPet(snap);
  return snap;
}

/** Rewards real work: agent runs and checked-off tasks are the only food. */
export async function feed(amount: number): Promise<PetSnapshot> {
  const state = await getPet();
  state.vitals.joy += amount;
  state.vitals.focus += amount * 0.4;
  state.xp += amount;
  state.fedAt = Date.now();
  normalize(state);
  const snap = await present(await save(state));
  await paintPet(snap);
  return snap;
}

/** A finished mini-game. Capped per day so it stays a treat, not a joy faucet. */
export async function scoreGame(score: number): Promise<PetSnapshot> {
  const state = await getPet();
  if (state.habits.plays < MAX_PLAYS_PER_DAY) {
    const gain = Math.min(14, Math.max(0, score) * 1.4);
    state.vitals.joy += gain;
    state.vitals.energy += gain * 0.25;
    state.xp += gain;
    state.habits.plays += 1;
    state.playedAt = Date.now();
    normalize(state);
    await save(state);
  }
  const snap = await present(state);
  await paintPet(snap);
  return snap;
}

/** Stands the screen-time clock down and pays the pet in zen for it. */
export async function takeBreak(): Promise<PetSnapshot> {
  const runtime = await readRuntime();
  runtime.session = 0;
  await localSet(RUNTIME_KEY, runtime);

  const state = await getPet();
  state.traits.zen += 8;
  state.habits.breaks += 1;
  state.vitals.energy += 10;
  state.vitals.joy += 6;
  state.xp += 6;
  normalize(state);
  const snap = await present(await save(state));
  await paintPet(snap);
  return snap;
}

/** Closes stale tabs, which is the only thing that restores hygiene. */
export async function tidy(): Promise<{ closed: number; pet: PetSnapshot }> {
  const now = Date.now();
  const runtime = await readRuntime();
  const tabs = await chrome.tabs.query({ pinned: false });
  const stale = tabs.filter((tab) => {
    if (tab.id == null || tab.active || tab.audible) return false;
    const accessed = asNumber((tab as { lastAccessed?: number }).lastAccessed, 0);
    const last = Math.max(accessed, asNumber(runtime.seen[String(tab.id)], now));
    return now - last > DEAD_TAB_MS;
  });

  const ids = stale.map((tab) => tab.id).filter((id): id is number => id != null);
  if (ids.length) await chrome.tabs.remove(ids);

  const state = await getPet();
  state.vitals.hygiene += Math.min(40, 6 + ids.length * 3);
  state.vitals.energy += Math.min(20, ids.length * 1.5);
  state.xp += ids.length;
  normalize(state);
  const pet = await present(await save(state));
  await paintPet(pet);
  return { closed: ids.length, pet };
}

export async function rename(name: string): Promise<PetSnapshot> {
  const state = await getPet();
  state.name = name.trim().slice(0, 24) || state.name;
  return present(await save(state));
}

/* ---------------- tasks ---------------- */

export async function listTasks(): Promise<PetTask[]> {
  return asArray<Partial<PetTask>>(await localGet<PetTask[]>(TASKS_KEY, [])).map((task) => ({
    id: asString(task.id),
    text: asString(task.text),
    done: task.done === true,
    at: asNumber(task.at)
  }));
}

export async function addTask(text: string): Promise<PetTask[]> {
  const clean = text.trim().slice(0, 160);
  if (!clean) throw new Error('Write something to do first.');
  const tasks = await listTasks();
  tasks.unshift({ id: `t_${Date.now().toString(36)}`, text: clean, done: false, at: Date.now() });
  await localSet(TASKS_KEY, tasks.slice(0, 50));
  return listTasks();
}

export async function toggleTask(id: string): Promise<{ tasks: PetTask[]; pet: PetSnapshot }> {
  const tasks = await listTasks();
  const task = tasks.find((entry) => entry.id === id);
  if (!task) throw new Error('That task is gone.');
  task.done = !task.done;
  await localSet(TASKS_KEY, tasks);

  const state = await getPet();
  state.habits.tasksDone = Math.max(0, state.habits.tasksDone + (task.done ? 1 : -1));
  await save(state);
  const pet = task.done ? await feed(10) : await present(await getPet());
  return { tasks, pet };
}

export async function removeTask(id: string): Promise<PetTask[]> {
  const tasks = await listTasks();
  await localSet(TASKS_KEY, tasks.filter((task) => task.id !== id));
  return listTasks();
}

/* ---------------- lifecycle ---------------- */

export async function initPet(): Promise<void> {
  const settings = await getSettings();
  if (!settings.pet) {
    await chrome.alarms.clear(PET_ALARM);
    await clearPetIcon();
    return;
  }
  const existing = await chrome.alarms.get(PET_ALARM);
  if (!existing) await chrome.alarms.create(PET_ALARM, { periodInMinutes: 1, delayInMinutes: 0.1 });
  await paintPet(await snapshot());
}
