import { asArray, asEnum, asNumber, asString } from '../lib/coerce';
import { getSettings, localGet, localSet } from '../lib/store';
import type {
  PetDay,
  PetHabits,
  PetIssue,
  PetMood,
  PetSnapshot,
  PetState,
  PetTask,
  PetVitals,
  Settings
} from '../lib/types';
import { PET_MOODS } from '../lib/types';
import { clearPetIcon, paintPet } from './pet-icon';

/**
 * The pet's vitals are a pure function of browsing habits. Nothing here can be
 * topped up directly — the only way to raise a stat is to change the behaviour
 * that drains it, which is the whole point of the companion.
 */

const KEY = 'pet';
const RUNTIME_KEY = 'petRuntime';
const TASKS_KEY = 'petTasks';

export const PET_ALARM = 'awc-pet';

/** Untouched for this long and a tab is clutter, not context. */
const DEAD_TAB_MS = 8 * 60 * 60 * 1000;
/** Minutes of unbroken time on a distracting site before it counts as doomscrolling. */
const DOOMSCROLL_MINUTES = 12;
const MAX_TICK_MINUTES = 6;

type SiteKind = 'focus' | 'distract' | 'neutral' | 'away';

interface PetRuntime {
  lastTick: number;
  kind: SiteKind;
  streak: number;
  seen: Record<string, number>;
}

const START_VITALS: PetVitals = { health: 78, energy: 80, focus: 70, hygiene: 90, joy: 72 };

function today(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

const clamp = (v: number): number => (v < 0 ? 0 : v > 100 ? 100 : v);

function defaults(): PetState {
  return {
    name: 'Byte',
    vitals: { ...START_VITALS },
    habits: { tabs: 0, deadTabs: 0, focusMinutes: 0, distractMinutes: 0, doomscrollMinutes: 0, tasksDone: 0 },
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

export async function getPet(): Promise<PetState> {
  const saved = await localGet<Partial<PetState>>(KEY, {});
  const base = defaults();
  const vitals = (saved.vitals ?? {}) as Partial<PetVitals>;
  const habits = (saved.habits ?? {}) as Partial<PetHabits>;
  return {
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
      tasksDone: asNumber(habits.tasksDone)
    },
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
  await localSet(KEY, state);
  return state;
}

/* ---------------- habit sampling ---------------- */

function hostOf(url: string | undefined): string {
  if (!url) return '';
  try {
    return new URL(url).hostname.toLowerCase();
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
  try {
    const window = await chrome.windows.getLastFocused({ populate: false });
    if (window.focused) {
      const [active] = await chrome.tabs.query({ active: true, windowId: window.id });
      if (active) kind = classify(hostOf(active.url), settings);
    }
  } catch {
    /* no focused window */
  }

  return { kind, tabs: tabs.length, deadTabs };
}

/** Advances vitals by the time elapsed since the previous tick. */
export async function tick(): Promise<PetSnapshot> {
  const settings = await getSettings();
  const state = await rollDay(await getPet());
  if (!settings.pet) return withIssues(state, settings.tabBudget);

  const now = Date.now();
  const runtime = await localGet<PetRuntime>(RUNTIME_KEY, { lastTick: 0, kind: 'neutral', streak: 0, seen: {} });
  const minutes = runtime.lastTick ? Math.min(MAX_TICK_MINUTES, (now - runtime.lastTick) / 60000) : 1;
  runtime.lastTick = now;

  const { kind, tabs, deadTabs } = await sample(settings, runtime, now);
  runtime.streak = kind === runtime.kind ? runtime.streak + minutes : 0;
  runtime.kind = kind;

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

  v.hygiene += (deadTabs > 0 ? -Math.min(1.6, deadTabs * 0.05) : 0.4) * minutes;
  v.joy -= 0.06 * minutes;

  normalize(state);
  await localSet(RUNTIME_KEY, runtime);
  const snap = withIssues(await save(state), settings.tabBudget);
  await paintPet(snap);
  return snap;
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
  state.habits = { ...state.habits, focusMinutes: 0, distractMinutes: 0, doomscrollMinutes: 0, tasksDone: 0 };
  state.day = day;
  return save(state);
}

/* ---------------- mood ---------------- */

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

function issuesFor(state: PetState, budget: number): PetIssue[] {
  const { habits: h, vitals: v } = state;
  const issues: PetIssue[] = [];
  if (h.tabs > budget) {
    issues.push({
      id: 'tabs',
      text: `${h.tabs} tabs open — ${h.tabs - budget} over your budget of ${budget}.`,
      severity: h.tabs > budget * 2 ? 'bad' : 'warn'
    });
  }
  if (h.deadTabs > 0) {
    issues.push({
      id: 'dead',
      text: `${h.deadTabs} tab${h.deadTabs === 1 ? '' : 's'} untouched for 8+ hours.`,
      severity: h.deadTabs > 5 ? 'bad' : 'warn'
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

/* ---------------- care actions ---------------- */

export async function snapshot(): Promise<PetSnapshot> {
  const settings = await getSettings();
  const state = await rollDay(await getPet());
  return withIssues(state, settings.tabBudget);
}

/** Rewards real work: agent runs and checked-off tasks are the only food. */
export async function feed(amount: number): Promise<PetSnapshot> {
  const state = await getPet();
  state.vitals.joy += amount;
  state.vitals.focus += amount * 0.4;
  state.xp += amount;
  state.fedAt = Date.now();
  normalize(state);
  const snap = await withIssuesFromSettings(await save(state));
  await paintPet(snap);
  return snap;
}

export async function play(): Promise<PetSnapshot> {
  const state = await getPet();
  const since = Date.now() - state.playedAt;
  if (since > 20 * 60 * 1000) {
    state.vitals.joy += 8;
    state.vitals.energy += 3;
    state.playedAt = Date.now();
    normalize(state);
    await save(state);
  }
  return withIssuesFromSettings(state);
}

/** Closes stale tabs, which is the only thing that restores hygiene. */
export async function tidy(): Promise<{ closed: number; pet: PetSnapshot }> {
  const now = Date.now();
  const runtime = await localGet<PetRuntime>(RUNTIME_KEY, { lastTick: 0, kind: 'neutral', streak: 0, seen: {} });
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
  const pet = await withIssuesFromSettings(await save(state));
  await paintPet(pet);
  return { closed: ids.length, pet };
}

export async function rename(name: string): Promise<PetSnapshot> {
  const state = await getPet();
  state.name = name.trim().slice(0, 24) || state.name;
  return withIssuesFromSettings(await save(state));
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
  const pet = task.done ? await feed(10) : await withIssuesFromSettings(await getPet());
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

async function withIssuesFromSettings(state: PetState): Promise<PetSnapshot> {
  const settings = await getSettings();
  return withIssues(state, settings.tabBudget);
}

function withIssues(state: PetState, budget: number): PetSnapshot {
  const mood = asEnum(PET_MOODS, moodFor(state));
  const lines = LINES[mood];
  return {
    ...state,
    mood,
    // Rotate the line by the hour so it varies without flickering mid-session.
    says: lines[new Date().getHours() % lines.length],
    issues: issuesFor(state, budget)
  };
}
