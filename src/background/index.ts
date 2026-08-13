import { errorMessage } from '../lib/errors';
import type { MessageHandlers, MessageType, TabMessage } from '../lib/messages';
import { getSettings, saveSettings } from '../lib/store';
import { API_FORMATS, type GraphDoc, type Page } from '../lib/types';
import { asEnum, asString } from '../lib/coerce';
import { analyzeClaims, bridgeSelection, rewritePage, summarizePage } from './analysis';
import * as api from './api';
import { explainCode, repoWiki } from './code';
import * as graph from './graph';
import * as monitors from './monitors';
import * as pet from './pet';

/* ---------------- lifecycle ---------------- */

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: 'awc-bridge',
      title: 'Cross-reference with my tools',
      contexts: ['selection']
    });
    chrome.contextMenus.create({
      id: 'awc-monitor',
      title: 'Monitor this page…',
      contexts: ['page', 'link']
    });
    chrome.contextMenus.create({
      id: 'awc-graph',
      title: 'Add page to research graph',
      contexts: ['page']
    });
  });
  run(monitors.initMonitors());
  run(pet.initPet());
  run(api.initApi());
});

chrome.runtime.onStartup.addListener(() => {
  run(monitors.initMonitors());
  run(pet.initPet());
  run(api.initApi());
});

chrome.sidePanel?.setPanelBehavior?.({ openPanelOnActionClick: true }).catch(() => {});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === monitors.MONITOR_ALARM) run(monitors.runDueMonitors());
  if (alarm.name === pet.PET_ALARM) run(pet.tick());
});

chrome.commands.onCommand.addListener((command) => {
  if (command !== 'toggle-rail') return;
  run(
    chrome.tabs.query({ active: true, currentWindow: true }).then(([tab]) => {
      if (tab?.id != null) send(tab.id, { type: 'ui:toggleRail' });
    })
  );
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (tab?.id == null) return;
  if (info.menuItemId === 'awc-bridge') send(tab.id, { type: 'ui:bridge', selection: info.selectionText });
  if (info.menuItemId === 'awc-monitor') send(tab.id, { type: 'ui:monitor', url: info.linkUrl ?? tab.url });
  if (info.menuItemId === 'awc-graph') send(tab.id, { type: 'ui:addToGraph' });
});

chrome.notifications.onClicked.addListener((id) => {
  run(
    monitors.listMonitors().then((list) => {
      const monitor = list.find((m) => id.startsWith(`awc_${m.id}_`));
      if (monitor) void chrome.tabs.create({ url: monitor.url });
    })
  );
});

/** Background work with no caller to report to; log instead of leaving it unhandled. */
function run(work: Promise<unknown>): void {
  work.catch((error: unknown) => console.error('[awc]', errorMessage(error)));
}

function send(tabId: number, message: TabMessage): void {
  chrome.tabs.sendMessage(tabId, message).catch(() => {});
}

/* ---------------- message router ---------------- */

const handlers: MessageHandlers = {
  'settings:get': () => getSettings(),
  'settings:set': async ({ patch }) => {
    const settings = await saveSettings(patch);
    run(pet.initPet());
    return settings;
  },

  'page:analyze': async ({ page, force }) => {
    const analysis = await analyzeClaims(page, { force });
    run(pet.feed(4));
    return analysis;
  },
  'page:rewrite': ({ page, mode }) => rewritePage(page, mode),
  'selection:bridge': ({ selection, context }) => bridgeSelection(selection, context),

  'code:explain': ({ snippet }) => explainCode(snippet),
  'repo:wiki': ({ owner, repo }) => repoWiki({ owner, repo }),

  'graph:add': async ({ page }) => {
    await addPageToGraph(page);
    run(pet.feed(5));
    return { docs: await graph.getDocs() };
  },
  'graph:docs': () => graph.getDocs(),
  'graph:remove': async ({ url }) => {
    await graph.removeDoc(url);
    return graph.getDocs();
  },
  'graph:clear': () => graph.clearGraph(),
  'graph:synthesis': () => graph.getSynthesis(),
  'graph:synthesize': () => graph.synthesize(),
  'graph:collectOpenTabs': () => collectOpenTabs(),

  'monitors:list': () => monitors.listMonitors(),
  'monitors:add': (payload) => monitors.addMonitor(payload),
  'monitors:remove': async ({ id }) => {
    await monitors.removeMonitor(id);
    return monitors.listMonitors();
  },
  'monitors:check': ({ id }) => monitors.checkMonitor(id, { notify: false }),

  'api:status': ({ origin }, sender) => api.surface(api.senderOrigin(sender, origin)),
  'api:toggle': ({ origin, on }, sender) => api.toggleRecording(api.senderOrigin(sender, origin), on === true),
  'api:record': ({ samples }, sender) => api.recordSamples(api.senderOrigin(sender), samples),
  'api:clear': ({ origin }, sender) => api.clearSurface(api.senderOrigin(sender, origin)),
  'api:export': ({ origin, host, format }, sender) =>
    api.exportSurface(api.senderOrigin(sender, origin), asString(host), asEnum(API_FORMATS, format)),
  'api:explain': ({ origin, host }, sender) =>
    api.explainSurface(api.senderOrigin(sender, origin), asString(host)),

  'pet:get': () => pet.snapshot(),
  'pet:switch': ({ species }) => pet.switchTo(species),
  'pet:play': () => pet.snapshot(),
  'pet:game': ({ score }) => pet.scoreGame(score),
  'pet:break': () => pet.takeBreak(),
  'pet:tidy': () => pet.tidy(),
  'pet:rename': ({ name }) => pet.rename(name),
  'pet:tasks': () => pet.listTasks(),
  'pet:taskAdd': ({ text }) => pet.addTask(text),
  'pet:taskToggle': ({ id }) => pet.toggleTask(id),
  'pet:taskRemove': ({ id }) => pet.removeTask(id),

  'ui:openPanel': async (_payload, sender) => {
    const windowId = sender.tab?.windowId;
    if (windowId == null) throw new Error('No window context');
    // Chrome only allows this inside a user gesture; surface a hint if it refuses.
    await chrome.sidePanel.open({ windowId }).catch(() => {
      throw new Error('Click the extension icon in the toolbar to open the dashboard.');
    });
  },
  'ui:openTab': async ({ url }) => {
    await chrome.tabs.create({ url });
  }
};

// Dispatch is inherently dynamic; `MessageHandlers` still types every handler above.
type AnyHandler = (payload: any, sender: chrome.runtime.MessageSender) => unknown;

chrome.runtime.onMessage.addListener(
  (message: { type?: MessageType }, sender, sendResponse) => {
    // hasOwn: a bare lookup would resolve inherited keys like "constructor" to a callable.
    if (!message.type || !Object.hasOwn(handlers, message.type)) return false;
    const handler = handlers[message.type] as AnyHandler;

    // The requester may be gone by the time we answer; sendResponse then throws.
    const respond = (response: unknown): void => {
      try {
        sendResponse(response);
      } catch {
        /* receiver closed */
      }
    };

    // A handler that rejects an argument throws before returning a promise; the async
    // wrapper turns that into a rejection so it still comes back as { ok: false }.
    (async () => handler(message, sender))()
      .then((data) => respond({ ok: true, data }))
      .catch((error: unknown) => respond({ ok: false, error: errorMessage(error) }));
    return true; // keep the channel open for the async response
  }
);

/* ---------------- cross-tab collection ---------------- */

const SKIP = /^(chrome|edge|about|chrome-extension|devtools|view-source):/;

async function addPageToGraph(page: Page): Promise<void> {
  const summary = await summarizePage(page);
  await graph.recordDoc({ url: page.url, title: page.title, site: page.site, ...summary });
}

async function collectOpenTabs(): Promise<{ added: number; docs: GraphDoc[] }> {
  const settings = await getSettings();
  const tabs = (await chrome.tabs.query({ currentWindow: true })).filter(
    (tab) => tab.url && !SKIP.test(tab.url)
  );

  let added = 0;
  for (const tab of tabs.slice(0, 10)) {
    if (tab.id == null) continue;
    try {
      const [injection] = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        args: [settings.maxChars],
        func: (maxChars: number) => ({
          title: document.title,
          url: location.href,
          site: location.hostname,
          text: (document.body?.innerText ?? '').replace(/\n{3,}/g, '\n\n').slice(0, maxChars)
        })
      });
      const page = injection?.result;
      if (!page || page.text.length < 400) continue;
      await addPageToGraph(page);
      added++;
    } catch {
      /* restricted tab, skip */
    }
  }
  return { added, docs: await graph.getDocs() };
}
