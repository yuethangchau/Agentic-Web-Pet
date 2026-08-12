import { errorMessage } from '../lib/errors';
import type { PetIssue, PetSnapshot, PetTask } from '../lib/types';
import { mountPet } from '../pet/scene';
import type { PetScene } from '../pet/scene';
import { bg, h, toast } from './dom';

const STATS = [
  { key: 'health', label: 'Health' },
  { key: 'energy', label: 'Energy' },
  { key: 'focus', label: 'Focus' },
  { key: 'hygiene', label: 'Kempt' },
  { key: 'joy', label: 'Joy' }
] as const;

/** Only one pet scene may exist; switching tabs tears the old one down. */
let live: { scene: PetScene | null; timer: number } | null = null;

export async function renderPet(container: HTMLElement): Promise<void> {
  teardown();
  container.replaceChildren(h('p', { class: 'hint' }, 'Waking up…'));

  const [pet, tasks] = await Promise.all([bg('pet:get'), bg('pet:tasks')]);

  const canvas = h('canvas', { class: 'pet-canvas', title: 'Give them a poke' });
  const bubble = h('div', { class: 'pet-says' });
  const name = h('input', { class: 'pet-name', maxlength: '24', title: 'Rename', spellcheck: 'false' });
  const level = h('span', { class: 'pet-level' });
  const stage = h('div', { class: 'pet-stage' }, canvas, bubble, h('div', { class: 'pet-id' }, name, level));

  const bars = h('div', { class: 'pet-stats' });
  const issues = h('div', { class: 'pet-issues' });
  const habits = h('div', { class: 'pet-habits' });
  const taskList = h('div', { class: 'pet-tasks' });

  let scene: PetScene | null = null;
  try {
    scene = mountPet(canvas, pet);
  } catch {
    stage.replaceChildren(h('p', { class: 'hint' }, '3D unavailable in this browser — stats still work.'));
  }
  // Registered before the rest of the view builds, so a later throw cannot orphan the loop.
  live = { scene, timer: 0 };

  const paint = (next: PetSnapshot): void => {
    scene?.update(next);
    bubble.textContent = next.says;
    if (document.activeElement !== name) name.value = next.name;
    level.textContent = `lv ${next.level}${next.streak ? ` · ${next.streak}d streak` : ''}`;
    stage.dataset.mood = next.mood;
    bars.replaceChildren(...statBars(next));
    issues.replaceChildren(...issueCards(next, refreshNow));
    habits.replaceChildren(habitGrid(next));
  };

  async function refreshNow(): Promise<void> {
    try {
      paint(await bg('pet:get'));
    } catch {
      /* worker asleep; the next tick will catch up */
    }
  }

  const renderTasks = (list: PetTask[]): void => {
    taskList.replaceChildren(...taskRows(list, paint, renderTasks));
  };

  name.addEventListener('change', () => {
    void bg('pet:rename', { name: name.value }).then(paint).catch(reportError);
  });

  const play = h(
    'button',
    {
      class: 'btn',
      onclick: async () => {
        scene?.cheer();
        try {
          paint(await bg('pet:play'));
        } catch (error) {
          reportError(error);
        }
      }
    },
    'Play'
  );

  const tidy = confirmingButton('Tidy stale tabs', 'Close them?', 'btn primary', async () => {
    const { closed, pet: next } = await bg('pet:tidy');
    paint(next);
    toast(closed ? `Closed ${closed} stale tab${closed === 1 ? '' : 's'}` : 'Nothing stale to close');
  });

  const draft = h('input', { type: 'text', placeholder: 'Finish the migration doc…', maxlength: '160' });
  const addTask = async (): Promise<void> => {
    if (!draft.value.trim()) return;
    try {
      renderTasks(await bg('pet:taskAdd', { text: draft.value }));
      draft.value = '';
    } catch (error) {
      reportError(error);
    }
  };
  draft.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') void addTask();
  });

  container.replaceChildren(
    stage,
    h('div', { class: 'row', style: 'margin-top:8px' }, tidy, play),
    bars,
    issues,
    h('h2', {}, 'Today'),
    habits,
    h('h2', {}, 'Tasks feed them'),
    h('div', { class: 'row' }, draft, h('button', { class: 'btn', onclick: () => void addTask() }, 'Add')),
    taskList
  );

  paint(pet);
  renderTasks(tasks);

  live.timer = window.setInterval(() => void refreshNow(), 20000);
}

/** Stops the render loop when the panel moves to another tab. */
export function disposePet(): void {
  teardown();
}

function teardown(): void {
  if (!live) return;
  clearInterval(live.timer);
  live.scene?.destroy();
  live = null;
}

function statBars(pet: PetSnapshot): HTMLElement[] {
  return STATS.map(({ key, label }) => {
    const value = Math.round(pet.vitals[key]);
    return h(
      'div',
      { class: 'pet-stat' },
      h('span', { class: 'pet-stat-label', text: label }),
      h('div', { class: 'bar' }, h('i', { class: tone(value), style: `width:${value}%` })),
      h('span', { class: 'pet-stat-value', text: String(value) })
    );
  });
}

const tone = (value: number): string => (value >= 70 ? 'ok' : value >= 45 ? 'warn' : 'bad');

function issueCards(pet: PetSnapshot, after: () => Promise<void>): HTMLElement[] {
  if (!pet.issues.length) {
    return [h('p', { class: 'hint' }, `${pet.name} is thriving on your habits today.`)];
  }
  return pet.issues.map((issue) =>
    h(
      'div',
      { class: `pet-issue ${issue.severity}` },
      h('span', { text: issue.text }),
      fixFor(issue, after)
    )
  );
}

function fixFor(issue: PetIssue, after: () => Promise<void>): HTMLElement | null {
  if (issue.id === 'tabs' || issue.id === 'dead') {
    return confirmingButton('Fix', 'Sure?', 'btn', async () => {
      const { closed } = await bg('pet:tidy');
      toast(closed ? `Closed ${closed} stale tab${closed === 1 ? '' : 's'}` : 'Nothing stale to close');
      await after();
    });
  }
  return null;
}

/** Closing tabs cannot be undone from here, so it always takes two clicks. */
function confirmingButton(
  label: string,
  confirmLabel: string,
  className: string,
  action: () => Promise<void>
): HTMLButtonElement {
  let armed = false;
  let disarm: ReturnType<typeof setTimeout> | undefined;

  const button = h(
    'button',
    {
      class: className,
      onclick: async () => {
        if (!armed) {
          armed = true;
          button.textContent = confirmLabel;
          button.classList.add('danger');
          disarm = setTimeout(() => {
            armed = false;
            button.textContent = label;
            button.classList.remove('danger');
          }, 4000);
          return;
        }
        clearTimeout(disarm);
        armed = false;
        button.textContent = label;
        button.classList.remove('danger');
        try {
          await action();
        } catch (error) {
          reportError(error);
        }
      }
    },
    label
  );
  return button;
}

function habitGrid(pet: PetSnapshot): HTMLElement {
  const cells: [string, string][] = [
    ['Tabs open', String(pet.habits.tabs)],
    ['Stale tabs', String(pet.habits.deadTabs)],
    ['Focused', `${Math.round(pet.habits.focusMinutes)}m`],
    ['Distracted', `${Math.round(pet.habits.distractMinutes)}m`],
    ['Doomscroll', `${Math.round(pet.habits.doomscrollMinutes)}m`],
    ['Tasks done', String(pet.habits.tasksDone)]
  ];
  return h(
    'div',
    { class: 'pet-grid' },
    cells.map(([label, value]) =>
      h('div', { class: 'pet-cell' }, h('b', { text: value }), h('span', { text: label }))
    )
  );
}

function taskRows(
  tasks: PetTask[],
  paint: (pet: PetSnapshot) => void,
  rerender: (tasks: PetTask[]) => void
): HTMLElement[] {
  if (!tasks.length) return [h('p', { class: 'hint' }, 'No tasks yet. Checking one off is a full meal.')];

  return tasks.map((task) =>
    h(
      'label',
      { class: `pet-task${task.done ? ' done' : ''}` },
      h('input', {
        type: 'checkbox',
        checked: task.done,
        onchange: async () => {
          try {
            const result = await bg('pet:taskToggle', { id: task.id });
            paint(result.pet);
            rerender(result.tasks);
          } catch (error) {
            reportError(error);
          }
        }
      }),
      h('span', { text: task.text }),
      h(
        'button',
        {
          class: 'btn danger pet-task-remove',
          title: 'Remove',
          onclick: async (event) => {
            event.preventDefault();
            try {
              rerender(await bg('pet:taskRemove', { id: task.id }));
            } catch (error) {
              reportError(error);
            }
          }
        },
        '×'
      )
    )
  );
}

function reportError(error: unknown): void {
  toast(errorMessage(error), 'error');
}
