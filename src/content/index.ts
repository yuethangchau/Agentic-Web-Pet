import { errorMessage } from '../lib/errors';
import { extractPage } from '../lib/extract';
import type { TabMessage } from '../lib/messages';
import { initApiBridge } from './api';
import { initRepoWiki } from './code';
import { ensureRail, openRail, promptMonitor, toggleRail } from './rail';
import { initSelectionBar, runBridge } from './selection';
import { bg, toast } from './ui';

if (window.top === window && document.body) {
  void init();
}

async function init(): Promise<void> {
  ensureRail();
  initSelectionBar();
  initRepoWiki();
  initApiBridge();

  chrome.runtime.onMessage.addListener((message: TabMessage) => {
    switch (message.type) {
      case 'ui:toggleRail':
        toggleRail();
        break;
      case 'ui:bridge':
        void runBridge(message.selection);
        break;
      case 'ui:monitor':
        void promptMonitor(message.url ?? location.href, document.title);
        break;
      case 'ui:addToGraph':
        void addToGraph();
        break;
    }
  });

  try {
    const settings = await bg('settings:get');
    const host = location.hostname;
    const ambientHere =
      settings.ambient &&
      (!settings.ambientDomains.length || settings.ambientDomains.some((d) => host.endsWith(d)));
    if (ambientHere && settings.apiKey && looksLikeArticle()) openRail('facts');
  } catch {
    /* worker asleep, ignore */
  }
}

function looksLikeArticle(): boolean {
  const text = document.body?.innerText ?? '';
  return text.length > 1800 && document.querySelectorAll('p').length > 5;
}

async function addToGraph(): Promise<void> {
  try {
    const { docs } = await bg('graph:add', { page: extractPage(document, 12000) });
    toast(`Added to research graph (${docs.length} sources)`);
  } catch (error) {
    toast(errorMessage(error), 'error');
  }
}
