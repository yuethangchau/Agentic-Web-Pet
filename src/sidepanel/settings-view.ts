import { errorMessage } from '../lib/errors';
import type { Settings } from '../lib/types';
import { bg, h, toast } from './dom';

const MODELS: Record<Settings['provider'], string[]> = {
  gemini: ['gemini-3.5-flash-lite', 'gemini-3.6-flash', 'gemini-3.5-flash'],
  openai: ['llama-3.3-70b-versatile', 'gpt-4o-mini', 'qwen2.5-72b-instruct']
};

export async function renderSettings(container: HTMLElement): Promise<void> {
  const settings = await bg('settings:get');

  const provider = h(
    'select',
    { onchange: () => onProviderChange() },
    h('option', { value: 'gemini', selected: settings.provider === 'gemini' }, 'Google Gemini (free tier)'),
    h(
      'option',
      { value: 'openai', selected: settings.provider === 'openai' },
      'OpenAI-compatible (Groq, OpenRouter, Ollama…)'
    )
  );
  const apiKey = h('input', { type: 'password', value: settings.apiKey, placeholder: 'paste your API key' });
  const model = h('input', { value: settings.model, list: 'awc-models' });
  const datalist = h('datalist', { id: 'awc-models' });
  const baseUrl = h('input', { value: settings.baseUrl, placeholder: 'https://api.groq.com/openai/v1' });

  function onProviderChange(): void {
    const selected = provider.value === 'gemini' ? 'gemini' : 'openai';
    baseUrl.placeholder =
      selected === 'gemini'
        ? 'https://generativelanguage.googleapis.com/v1beta'
        : 'https://api.groq.com/openai/v1';
    datalist.replaceChildren(...MODELS[selected].map((name) => h('option', { value: name })));
  }
  onProviderChange();

  const ambient = h('input', { type: 'checkbox', checked: settings.ambient });
  const inlineBadges = h('input', { type: 'checkbox', checked: settings.inlineBadges });
  const deepwiki = h('input', { type: 'checkbox', checked: settings.deepwiki });
  const domains = h('input', {
    value: settings.ambientDomains.join(', '),
    placeholder: 'arxiv.org, news.ycombinator.com (blank = all sites)'
  });

  const connectors = settings.connectors.map((connector) => ({
    name: connector.name,
    input: h('input', { value: connector.url, placeholder: 'search URL with {q}, e.g. https://…?q={q}' })
  }));

  const pet = h('input', { type: 'checkbox', checked: settings.pet });
  const tabBudget = h('input', { type: 'number', min: '5', step: '5', value: String(settings.tabBudget) });
  const breakMinutes = h('input', { type: 'number', min: '0', step: '15', value: String(settings.breakMinutes) });
  const focusSites = h('textarea', {
    value: settings.focusSites.join(', '),
    placeholder: 'github.com, docs.google.com'
  });
  const distractSites = h('textarea', {
    value: settings.distractSites.join(', '),
    placeholder: 'reddit.com, tiktok.com'
  });
  const domainsOf = (field: HTMLTextAreaElement): string[] =>
    field.value
      .split(',')
      .map((domain) => domain.trim().toLowerCase())
      .filter(Boolean);

  const save = h(
    'button',
    {
      class: 'btn primary',
      onclick: async () => {
        try {
          await bg('settings:set', {
            patch: {
              provider: provider.value === 'gemini' ? 'gemini' : 'openai',
              apiKey: apiKey.value.trim(),
              model: model.value.trim(),
              baseUrl: baseUrl.value.trim(),
              ambient: ambient.checked,
              inlineBadges: inlineBadges.checked,
              deepwiki: deepwiki.checked,
              ambientDomains: domains.value
                .split(',')
                .map((domain) => domain.trim())
                .filter(Boolean),
              connectors: connectors.map((c) => ({ name: c.name, url: c.input.value.trim() })),
              pet: pet.checked,
              tabBudget: Math.max(5, Number(tabBudget.value) || 20),
              breakMinutes: Math.max(0, Number(breakMinutes.value) || 0),
              focusSites: domainsOf(focusSites),
              distractSites: domainsOf(distractSites)
            }
          });
          toast('Settings saved');
        } catch (error) {
          toast(errorMessage(error), 'error');
        }
      }
    },
    'Save settings'
  );

  const test = h(
    'button',
    {
      class: 'btn',
      onclick: async (event) => {
        const button = event.currentTarget;
        button.disabled = true;
        button.textContent = 'Testing…';
        try {
          const result = await bg('page:rewrite', {
            page: {
              title: 'Test',
              url: 'about:blank',
              site: '',
              text: 'The sky is blue because of Rayleigh scattering.'
            },
            mode: 'tldr'
          });
          toast(result.markdown ? 'Connection OK' : 'Empty response', result.markdown ? 'info' : 'error');
        } catch (error) {
          toast(errorMessage(error), 'error');
        }
        button.disabled = false;
        button.textContent = 'Test connection';
      }
    },
    'Test connection'
  );

  container.replaceChildren(
    h('h2', {}, 'Model'),
    h('label', {}, 'Provider'),
    provider,
    h('label', {}, 'API key'),
    apiKey,
    h('label', {}, 'Model'),
    model,
    datalist,
    h('div', {}, h('label', {}, 'Base URL (optional — leave blank for the provider default)'), baseUrl),
    h('h2', {}, 'Behaviour'),
    h('div', { class: 'inline' }, ambient, h('span', {}, 'Open the rail automatically on article pages')),
    h('div', { class: 'inline' }, inlineBadges, h('span', {}, 'Insert inline trust badges into the page')),
    h(
      'div',
      { class: 'inline' },
      deepwiki,
      h('span', {}, 'Offer a DeepWiki link on GitHub repos (sends owner/repo to deepwiki.com)')
    ),
    h('label', {}, 'Limit ambient mode to these domains'),
    domains,
    h('h2', {}, 'Virtual pet'),
    h('div', { class: 'inline' }, pet, h('span', {}, 'Track habits and show the pet on the toolbar icon')),
    h('label', {}, 'Tab budget (energy drains past this many open tabs)'),
    tabBudget,
    h('label', {}, 'Nag for a break after this many minutes at the screen (0 = never)'),
    breakMinutes,
    h('label', {}, 'Sites that count as focused work'),
    focusSites,
    h('label', {}, 'Sites that count as distraction'),
    distractSites,
    h('h2', {}, 'Tool connectors'),
    h('p', { class: 'hint' }, 'Search URL templates. {q} is replaced with the generated query.'),
    ...connectors.map((c) => h('div', {}, h('label', {}, c.name), c.input)),
    h('div', { class: 'row', style: 'margin-top:14px' }, save, test),
    h(
      'p',
      { class: 'hint', style: 'margin-top:14px' },
      'Keys are stored in chrome.storage.sync and only ever used by the background worker.'
    )
  );
}
