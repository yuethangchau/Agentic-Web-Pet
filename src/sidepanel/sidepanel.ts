import { bg, byId, refresh } from './dom';
import { renderGraph } from './graph-view';
import { renderMonitors } from './monitors-view';
import { renderSettings } from './settings-view';

const views = {
  graph: renderGraph,
  monitors: renderMonitors,
  settings: renderSettings
};

type Tab = keyof typeof views;

function show(tab: Tab): void {
  for (const button of document.querySelectorAll<HTMLElement>('#tabs button')) {
    button.classList.toggle('active', button.dataset.tab === tab);
  }
  for (const section of document.querySelectorAll('.tab')) {
    section.classList.toggle('hidden', section.id !== `tab-${tab}`);
  }
  refresh(views[tab], byId(`tab-${tab}`));
}

byId('tabs').addEventListener('click', (event) => {
  if (!(event.target instanceof HTMLElement)) return;
  const tab = event.target.dataset.tab;
  if (tab && tab in views) show(tab as Tab);
});

byId('toast').classList.add('hidden');

async function start(): Promise<void> {
  try {
    const settings = await bg('settings:get');
    show(settings.apiKey ? 'graph' : 'settings');
  } catch {
    show('settings');
  }
}

void start();
