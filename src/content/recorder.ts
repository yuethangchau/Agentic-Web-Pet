import { inferShape } from '../lib/shape';
import type { ApiKind, ApiSample, Shape } from '../lib/types';

/**
 * Page-world API recorder. Registered by the worker only while the user has
 * recording switched on for this origin, and injected into the MAIN world because
 * that is the only place `fetch`, `XMLHttpRequest` and `WebSocket` can be wrapped.
 *
 * What it captures: method, path, status, duration, header *names*, query parameter
 * *names*, and the *shape* of JSON bodies. What it never captures: any header value,
 * any body value, any query value, any cookie. Bodies are turned into a shape here,
 * in the page, and the text is dropped immediately — nothing value-bearing crosses
 * the postMessage boundary, so nothing value-bearing can reach storage or the model.
 *
 * This code shares a world with the page, so it is not trusted by the rest of the
 * extension: the isolated content script re-validates everything it receives.
 */

const TAG = 'awc:api';
const FLUSH_MS = 700;
const MAX_QUEUE = 60;
const MAX_BODY = 250_000;
const MAX_WS_FRAMES = 8;

const MARKER = '__awcApiRecorder';

declare global {
  interface Window {
    [MARKER]?: true;
  }
}

// References taken before the page has a chance to replace them.
const origFetch = window.fetch;
const origOpen = XMLHttpRequest.prototype.open;
const origSend = XMLHttpRequest.prototype.send;
const origSetHeader = XMLHttpRequest.prototype.setRequestHeader;
const OrigWebSocket = window.WebSocket;
const origWsSend = OrigWebSocket.prototype.send;
const parse = JSON.parse;
const post = window.postMessage.bind(window);
const now = () => Date.now();

if (!window[MARKER] && location.protocol.startsWith('http')) {
  window[MARKER] = true;
  install();
}

/* ---------------- outbound queue ---------------- */

const queue: ApiSample[] = [];
let timer = 0;

function emit(sample: ApiSample): void {
  if (queue.length >= MAX_QUEUE) return; // a chatty page must not be able to flood us
  queue.push(sample);
  if (!timer) timer = window.setTimeout(flush, FLUSH_MS);
}

function flush(): void {
  timer = 0;
  const samples = queue.splice(0, MAX_QUEUE);
  if (!samples.length) return;
  try {
    post({ awc: TAG, samples }, location.origin);
  } catch {
    /* opaque origin, nothing to do */
  }
}

/* ---------------- shaping ---------------- */

function shapeOfText(text: unknown): Shape | null {
  if (typeof text !== 'string' || !text || text.length > MAX_BODY) return null;
  try {
    return inferShape(parse(text));
  } catch {
    return null;
  }
}

function isJson(contentType: string | null): boolean {
  return /\bjson\b/i.test(contentType ?? '');
}

/** Header names, taken without ever touching a value. */
function headerNames(source: HeadersInit | null | undefined): string[] {
  if (!source) return [];
  try {
    if (Array.isArray(source)) return source.map((pair) => String(pair?.[0] ?? ''));
    if (typeof (source as Headers).forEach === 'function') {
      const names: string[] = [];
      (source as Headers).forEach((_value, name) => names.push(name));
      return names;
    }
    return Object.keys(source as Record<string, string>);
  } catch {
    return [];
  }
}

/** Splits a URL into the parts we keep. Query *values* stop here. */
function place(raw: string): { url: string; query: string[]; kind: ApiKind } | null {
  try {
    const url = new URL(raw, location.href);
    if (!url.protocol.startsWith('http')) return null;
    const query: string[] = [];
    url.searchParams.forEach((_value, name) => query.push(name));
    const kind: ApiKind = /\/(graphql|gql)\/?$/i.test(url.pathname) ? 'graphql' : 'rest';
    return { url: url.origin + url.pathname, query: [...new Set(query)], kind };
  } catch {
    return null;
  }
}

function record(args: {
  raw: string;
  method: string;
  status: number;
  started: number;
  headers: string[];
  request: Shape | null;
  response: Shape | null;
  kind?: ApiKind;
}): void {
  const spot = place(args.raw);
  if (!spot) return;
  emit({
    kind: args.kind ?? spot.kind,
    method: args.method.toUpperCase().slice(0, 10),
    url: spot.url,
    query: spot.query,
    status: args.status,
    ms: Math.max(0, now() - args.started),
    headers: [...new Set(args.headers)].slice(0, 40),
    request: args.request,
    response: args.response
  });
}

/* ---------------- wrappers ---------------- */

function install(): void {
  wrapFetch();
  wrapXhr();
  wrapWebSocket();
}

function wrapFetch(): void {
  window.fetch = async function awcFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    const started = now();
    const res = await origFetch.call(window, input as RequestInfo, init);
    try {
      const request = input instanceof Request ? input : null;
      const raw = request ? request.url : String(input);
      const response = isJson(res.headers.get('content-type')) ? shapeOfText(await res.clone().text()) : null;
      record({
        raw,
        method: init?.method ?? request?.method ?? 'GET',
        status: res.status,
        started,
        headers: [...headerNames(init?.headers), ...headerNames(request?.headers)],
        request: shapeOfText(init?.body),
        response
      });
    } catch {
      /* recording must never change what the page sees */
    }
    return res;
  };
}

interface XhrMeta {
  raw: string;
  method: string;
  headers: string[];
  started: number;
}

const xhrs = new WeakMap<XMLHttpRequest, XhrMeta>();

function wrapXhr(): void {
  XMLHttpRequest.prototype.open = function awcOpen(
    this: XMLHttpRequest,
    method: string,
    url: string | URL,
    ...rest: unknown[]
  ) {
    xhrs.set(this, { raw: String(url), method: String(method), headers: [], started: now() });
    return (origOpen as (...a: unknown[]) => void).call(this, method, url, ...rest);
  } as typeof XMLHttpRequest.prototype.open;

  XMLHttpRequest.prototype.setRequestHeader = function awcSetHeader(
    this: XMLHttpRequest,
    name: string,
    value: string
  ) {
    const meta = xhrs.get(this);
    if (meta && meta.headers.length < 40) meta.headers.push(String(name));
    return origSetHeader.call(this, name, value);
  };

  XMLHttpRequest.prototype.send = function awcXhrSend(this: XMLHttpRequest, body?: Document | XMLHttpRequestBodyInit | null) {
    const meta = xhrs.get(this);
    if (meta) {
      meta.started = now();
      const request = shapeOfText(body);
      this.addEventListener('loadend', () => {
        try {
          record({ ...meta, status: this.status, request, response: xhrResponse(this) });
        } catch {
          /* ignore */
        }
      });
    }
    return origSend.call(this, body ?? null);
  };
}

function xhrResponse(xhr: XMLHttpRequest): Shape | null {
  try {
    if (xhr.responseType === 'json') return xhr.response == null ? null : inferShape(xhr.response);
    if (xhr.responseType && xhr.responseType !== 'text') return null;
    if (!isJson(xhr.getResponseHeader('content-type'))) return null;
    return shapeOfText(xhr.responseText);
  } catch {
    return null;
  }
}

function wrapWebSocket(): void {
  window.WebSocket = new Proxy(OrigWebSocket, {
    construct(target, args: [string | URL, (string | string[])?]) {
      const socket = new target(...args);
      try {
        watchSocket(socket, String(args[0]));
      } catch {
        /* ignore */
      }
      return socket;
    }
  });
}

function watchSocket(socket: WebSocket, raw: string): void {
  let sent = 0;
  let received = 0;

  const frame = (shape: Shape | null, outbound: boolean): void => {
    if (!shape) return;
    record({
      raw,
      method: 'WS',
      kind: 'ws',
      status: 101,
      started: now(),
      headers: [],
      request: outbound ? shape : null,
      response: outbound ? null : shape
    });
  };

  socket.addEventListener('message', (event: MessageEvent<unknown>) => {
    // Binary frames carry no key names, so there is nothing to learn and nothing to keep.
    if (received++ >= MAX_WS_FRAMES || typeof event.data !== 'string') return;
    frame(shapeOfText(event.data), false);
  });

  socket.send = function awcWsSend(this: WebSocket, data: Parameters<WebSocket['send']>[0]) {
    try {
      if (sent++ < MAX_WS_FRAMES && typeof data === 'string') frame(shapeOfText(data), true);
    } catch {
      /* ignore */
    }
    return origWsSend.call(this, data);
  };
}
