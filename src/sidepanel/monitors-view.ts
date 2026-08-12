import { errorMessage } from '../lib/errors';
import type { Monitor } from '../lib/types';
import { bg, h, refresh, toast } from './dom';

export async function renderMonitors(container: HTMLElement): Promise<void> {
  container.replaceChildren(h('p', { class: 'hint' }, 'Loading…'));
  const list = await bg('monitors:list');
  container.replaceChildren(addForm(container), listView(container, list));
}

function addForm(container: HTMLElement): HTMLElement {
  const url = h('input', { type: 'url', placeholder: 'https://store.example.com/item/123' });
  const condition = h('textarea', {
    placeholder:
      'Alert me when the price drops below $80 or it is back in stock, but only if shipping is under 3 days.'
  });
  const interval = h('input', { type: 'number', min: '15', step: '15', value: '60' });

  const useCurrentTab = h(
    'button',
    {
      class: 'btn',
      onclick: async () => {
        try {
          const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
          if (tab?.url) {
            url.value = tab.url;
            url.dataset.title = tab.title ?? '';
          }
        } catch (error) {
          toast(errorMessage(error), 'error');
        }
      }
    },
    'Use current tab'
  );

  const submit = h(
    'button',
    {
      class: 'btn primary',
      onclick: async () => {
        if (!url.value) return toast('Enter a URL', 'error');
        try {
          await bg('monitors:add', {
            url: url.value,
            title: url.dataset.title || url.value,
            condition: condition.value,
            intervalMinutes: Number(interval.value) || 60
          });
          toast('Monitor added');
          refresh(renderMonitors, container);
        } catch (error) {
          toast(errorMessage(error), 'error');
        }
      }
    },
    'Add monitor'
  );

  return h(
    'div',
    {},
    h('h2', {}, 'New monitor'),
    h('label', {}, 'Page URL'),
    url,
    h('div', { class: 'row', style: 'margin-top:6px' }, useCurrentTab),
    h('label', {}, 'Alert condition (plain English)'),
    condition,
    h('label', {}, 'Check every (minutes, min 15)'),
    interval,
    h('div', { class: 'row', style: 'margin-top:10px' }, submit)
  );
}

function listView(container: HTMLElement, list: Monitor[]): HTMLElement {
  if (!list.length) return h('p', { class: 'hint', style: 'margin-top:16px' }, 'No monitors yet.');

  return h(
    'div',
    {},
    h('h2', {}, `Active (${list.length})`),
    list.map((monitor) => {
      const state = monitor.lastState ?? {};
      return h(
        'div',
        { class: 'card' },
        h('div', { class: 'title', text: monitor.title }),
        h('div', { class: 'sub', text: monitor.url }),
        h('p', { class: 'muted', text: monitor.condition }),
        h(
          'div',
          {},
          state.price != null ? h('span', { class: 'tag', text: `${state.currency ?? ''}${state.price}` }) : null,
          state.inStock != null
            ? h('span', {
                class: `tag ${state.inStock ? 'ok' : 'bad'}`,
                text: state.inStock ? 'in stock' : 'out of stock'
              })
            : null,
          state.shippingDays != null
            ? h('span', { class: 'tag', text: `${state.shippingDays}d shipping` })
            : null,
          monitor.lastResult?.met ? h('span', { class: 'tag ok', text: 'condition met' }) : null,
          monitor.error ? h('span', { class: 'tag bad', text: monitor.error.slice(0, 40) }) : null
        ),
        monitor.lastResult?.reason ? h('p', { class: 'muted', text: monitor.lastResult.reason }) : null,
        h(
          'div',
          { class: 'foot' },
          h('span', {
            class: 'muted',
            text: monitor.lastChecked
              ? `checked ${new Date(monitor.lastChecked).toLocaleString()}`
              : 'never checked'
          }),
          h(
            'span',
            { class: 'row' },
            h(
              'button',
              {
                class: 'btn',
                onclick: async (event) => {
                  const button = event.currentTarget;
                  button.disabled = true;
                  button.textContent = 'Checking…';
                  try {
                    await bg('monitors:check', { id: monitor.id });
                  } catch (error) {
                    toast(errorMessage(error), 'error');
                  }
                  refresh(renderMonitors, container);
                }
              },
              'Check now'
            ),
            h(
              'button',
              {
                class: 'btn danger',
                onclick: async () => {
                  try {
                    await bg('monitors:remove', { id: monitor.id });
                  } catch (error) {
                    toast(errorMessage(error), 'error');
                  }
                  refresh(renderMonitors, container);
                }
              },
              'Delete'
            )
          )
        )
      );
    })
  );
}
