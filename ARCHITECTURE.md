# Architecture

How the extension is put together, and exactly where it plugs into the browser.

- [Execution contexts](#execution-contexts)
- [Why the split matters](#why-the-split-matters)
- [Browser APIs and permissions](#browser-apis-and-permissions)
- [Message protocol](#message-protocol)
- [Request lifecycle: fact-checking a page](#request-lifecycle-fact-checking-a-page)
- [Monitors: the background loop](#monitors-the-background-loop)
- [Cross-tab synthesis](#cross-tab-synthesis)
- [Storage map](#storage-map)
- [Service worker lifecycle](#service-worker-lifecycle)
- [Build pipeline](#build-pipeline)
- [Trust boundaries](#trust-boundaries)

---

## Execution contexts

The extension runs in four separate JavaScript worlds. They share no memory and no
variables — everything between them is message passing.

```
╔═══════════════════════════════════════════════════════════════════════════════╗
║                                  BROWSER                                      ║
║                                                                               ║
║  ┌─────────────────────────────────────────────────────────────────────────┐  ║
║  │  TAB PROCESS  (one per site, sandboxed)                                  │  ║
║  │                                                                          │  ║
║  │   ┌──────────────────────────┐      ┌─────────────────────────────────┐  │  ║
║  │   │   MAIN WORLD             │      │  ISOLATED WORLD                 │  │  ║
║  │   │   the website's own JS   │      │  content.js  (our code)         │  │  ║
║  │   │                          │      │                                 │  │  ║
║  │   │   • page scripts         │ ✗──✗ │  • rail (right-edge panel)      │  │  ║
║  │   │   • page variables       │ can't│  • selection action bar         │  │  ║
║  │   │   • page fetch()         │ see  │  • inline badges + highlights   │  │  ║
║  │   │                          │ each │  • in-place rewriter            │  │  ║
║  │   │                          │ other│                                 │  │  ║
║  │   │        ╲                 │      │              ╱                  │  │  ║
║  │   │         ╲   SHARED DOM   │      │             ╱                   │  │  ║
║  │   │          ╲──────────────────────────────────╱                     │  │  ║
║  │   └──────────────────────────┘      └─────────────────────────────────┘  │  ║
║  │                                                  │                        │  ║
║  └──────────────────────────────────────────────────┼────────────────────────┘  ║
║                                                     │ chrome.runtime            ║
║                                                     │ .sendMessage()            ║
║                                                     ▼                           ║
║  ┌──────────────────────────────────────────────────────────────────────────┐  ║
║  │  SERVICE WORKER   background.js        ★ the only place the API key lives │  ║
║  │                                                                           │  ║
║  │   message router · analysis · monitors · research graph · LLM client      │  ║
║  └──────────────────────────────────────────────────────────────────────────┘  ║
║           ▲                                              │                      ║
║           │ chrome.runtime.sendMessage()                  │ fetch()             ║
║           │                                              │                      ║
║  ┌────────┴─────────────────────────────┐                │                      ║
║  │  SIDE PANEL   sidepanel.js           │                │                      ║
║  │  browser sidebar, outside the page   │                │                      ║
║  │  research graph · monitors · settings│                │                      ║
║  └──────────────────────────────────────┘                │                      ║
╚══════════════════════════════════════════════════════════┼══════════════════════╝
                                                           ▼
                                            ┌──────────────────────────────┐
                                            │  LLM PROVIDER                │
                                            │  Gemini, or any              │
                                            │  OpenAI-compatible endpoint  │
                                            └──────────────────────────────┘
```

**Rail vs side panel** — two different things, easy to confuse:

| | Rail | Side panel |
|---|---|---|
| Where | Inside the web page, right edge | Browser's own sidebar, outside the page |
| Drawn by | `content.js` | `sidepanel.js` |
| Opened with | `Alt+Shift+A` or the ◈ button | Clicking the toolbar icon |
| Holds | Facts, Tailor, Tools for *this* page | Research graph, monitors, settings |

---

## Why the split matters

The content script runs in an **isolated world**: same DOM, separate JavaScript heap. The
page cannot read our variables and we cannot read the page's. That is what makes it safe to
inject UI into an arbitrary website.

The content script also has **no API key**, by design. It can't make LLM calls itself — it
asks the service worker to. So a malicious or compromised page has nothing to steal even if
it somehow reached our code.

All our UI lives in a **shadow root**, so the page's CSS can't reach in and break it, and
our CSS can't leak out and break the page. The only styles we apply to the page itself are
the badge, the highlight underline and the rewritten-article container.

```
document.body
├── <article>                 ← the real page, untouched
│   ├── <p>…<mark class="awc-mark">quoted claim</mark><span class="awc-badge">✓ 94%</span>…</p>
│   └── …
├── <div id="awc-rail-host">      #shadow-root → rail UI       ← style-isolated
├── <div id="awc-sel-host">       #shadow-root → selection bar  ← style-isolated
└── <div id="awc-toast-host">     #shadow-root → toasts         ← style-isolated
```

---

## Browser APIs and permissions

Every permission in `manifest.json`, and what it actually buys:

| Permission | Used for | Where |
|---|---|---|
| `storage` | Settings (sync) and cache/monitors/graph/pet (local) | worker, panel |
| `tabs` | Enumerating open tabs for cross-tab synthesis, and sampling tab count, staleness and the active site for the pet | worker |
| `scripting` | Reading text from other tabs (`executeScript`) | worker |
| `activeTab` | Acting on the current tab from the toolbar | worker |
| `alarms` | Waking the worker on a schedule for monitors and the pet's one-minute tick | worker |
| `notifications` | Desktop alert when a monitor condition fires | worker |
| `contextMenus` | Right-click → cross-reference / monitor / add to graph | worker |
| `sidePanel` | The dashboard sidebar | worker, panel |
| `<all_urls>` | Injecting the content script, and fetching monitored pages | content, worker |

`<all_urls>` is the broad one. It's required because the extension is meant to work on
whatever you happen to be reading. Nothing is transmitted from a page until you act on it —
see [Trust boundaries](#trust-boundaries).

Content scripts **cannot** run on `chrome://`, `edge://`, the extensions page, or the
Chrome Web Store. No rail will appear there; that's a browser restriction, not a bug.

---

## Message protocol

One router, one shape. Every call returns `{ ok: true, data }` or `{ ok: false, error }`,
so no caller has to guess how failures arrive.

```
   content.js / sidepanel.js                        background.js
   ─────────────────────────                        ─────────────
   bg('page:analyze', { page })  ──────────────►    handlers['page:analyze']
                                                            │
                                                            ▼
                                                    analyzeClaims(page)
                                                            │
   { ok: true, data: {...} }     ◄──────────────────────────┘
   { ok: false, error: "…" }     ◄── thrown errors are caught and returned
```

**Worker ← UI** (request/response):

| Type | Does |
|---|---|
| `settings:get` / `settings:set` | Read / merge-and-save settings |
| `page:analyze` | Fact-check a page (cached) |
| `page:rewrite` | Rewrite a page in a given mode (cached) |
| `selection:bridge` | Turn a selection into tool-specific queries |
| `code:explain` | Explain a highlighted code snippet (cached) |
| `repo:wiki` | Look up a DeepWiki page for `owner/repo` (cached) |
| `graph:add` | Summarise a page into the research graph |
| `graph:docs` / `graph:remove` / `graph:clear` | Manage graph sources |
| `graph:synthesis` / `graph:synthesize` | Read / build the synthesis |
| `graph:collectOpenTabs` | Summarise up to 10 open tabs |
| `monitors:list` / `:add` / `:remove` / `:check` | Manage and run monitors |
| `api:status` / `:toggle` / `:record` / `:clear` | Record and read a site's private API surface |
| `api:export` / `api:explain` | Emit TypeScript or OpenAPI / describe the protocol |
| `ui:openPanel` / `ui:openTab` | Open the side panel / a new tab |

**Worker → content** (fire and forget, from commands and context menus):

`ui:toggleRail` · `ui:bridge` · `ui:monitor` · `ui:addToGraph`

---

## Request lifecycle: fact-checking a page

What actually happens on `Alt+Shift+A`. Note the cache check *before* any network call.

```
 USER            CONTENT SCRIPT              SERVICE WORKER            PROVIDER
  │                    │                           │                      │
  │ Alt+Shift+A        │                           │                      │
  ├───────────────────►│                           │                      │
  │                    │ rail slides open (CSS)    │                      │
  │                    │                           │                      │
  │                    │ extractPage()             │                      │
  │                    │  • score containers       │                      │
  │                    │  • strip nav/ads/scripts  │                      │
  │                    │  • cap at 12,000 chars    │                      │
  │                    │                           │                      │
  │                    │ 'page:analyze'            │                      │
  │                    ├──────────────────────────►│                      │
  │                    │                           │ cacheGet(url+text)   │
  │                    │                           │                      │
  │                    │                    ┌──────┴──────┐               │
  │                    │              HIT   │             │  MISS         │
  │                    │◄───────────────────┘             ▼               │
  │                    │   (no network at all)     ask(CLAIMS prompt)     │
  │                    │                           ├─────────────────────►│
  │                    │                           │                      │ thinks
  │                    │                           │◄─────────────────────┤
  │                    │                           │ parse + normalise    │
  │                    │                           │  • clamp confidence  │
  │                    │                           │  • drop junk sources │
  │                    │                           │ cacheSet(6h)         │
  │                    │◄──────────────────────────┤                      │
  │                    │                           │                      │
  │                    │ render claim cards + lineage SVG                 │
  │                    │ applyInline() → walk DOM, wrap quotes, add badges│
  │◄───────────────────┤                           │                      │
```

`applyInline` matches the model's quote against the DOM **whitespace-insensitively** —
models normalise spacing, real HTML has newlines and indentation, so an exact match fails
far more often than you'd expect. It falls back to progressively shorter prefixes when a
quote straddles an inline element like `<strong>`.

---

## Monitors: the background loop

The only feature that runs without you. It's built to be cheap, because a naive
implementation burns a free-tier quota overnight.

```
  chrome.alarms  ── every N minutes ──►  wakes the service worker
                                                │
                                                ▼
                                     for each monitor past due
                                                │
                                                ▼
                              ┌──── tab already open on that URL? ────┐
                            YES                                       NO
                              │                                        │
                     executeScript → read live DOM            fetch() → htmlToText()
                              └──────────────┬─────────────────────────┘
                                             ▼
                                      hashKey(page text)
                                             │
                          ┌──────────────────┴──────────────────┐
              hash == lastHash                            hash changed
                          │                                     │
                          ▼                                     ▼
              ✔ STOP — zero API cost                  1 request: extract state
              (the common case)                       + evaluate your condition
                                                              │
                                                              ▼
                                            condition met AND state changed?
                                                              │
                                                             YES
                                                              ▼
                                                    chrome.notifications
```

The fingerprint check is the important part: a price page that hasn't moved costs
**nothing**. Merging extraction and evaluation into one prompt halved the remaining cost.

---

## Cross-tab synthesis

```
   Side panel: "Capture open tabs"
              │
              ▼
   chrome.tabs.query({ currentWindow: true })
              │  filter out chrome:// edge:// devtools:// etc.
              │  take first 10
              ▼
   for each tab:  chrome.scripting.executeScript  ──►  innerText (capped)
              │
              ▼
   summarizePage()  →  { summary, points[], topics[] }     ← cached 24h
              │
              ▼
   storage.local['graph:docs']   (URL-keyed, max 12, newest first)
              │
              ▼
   "Synthesize"  →  one request across all sources
              │
              ▼
   { concepts[], edges[], contradictions[], matrix, gaps[] }
              │
              ▼
   storage.local['graph:synthesis']  →  rendered as SVG concept map + table
```

Sources are keyed by URL and survive closing the tab — deliberately, so research isn't lost
when you tidy up.

---

## Storage map

```
chrome.storage.sync        ← follows your browser profile across devices
└── settings               { provider, apiKey, model, baseUrl, ambient,
                             ambientDomains[], inlineBadges, deepwiki, connectors[],
                             pet, tabBudget, breakMinutes, focusSites[], distractSites[] }

chrome.storage.local       ← this machine only
├── claims:<hash>          fact-check result          TTL 6h
├── rw:<mode>:<hash>       rewritten article          TTL 6h
├── code:<hash>            code explanation           TTL 6h
├── wiki:<hash>            DeepWiki lookup            TTL 7d hit / 1d miss
├── sum:<hash>             page summary               TTL 24h
├── graph:docs             research graph sources     no TTL, max 12
├── graph:synthesis        last synthesis result      no TTL
├── pet:byte               Byte's vitals, habits, traits, 14-day history
├── pet:gugu               Gugu's, kept entirely separate
├── petActive              which of the two you are looking after
├── petRuntime             last tick, site streak, screen-time session, per-tab last-seen
├── petTasks               the to-do list that feeds the pet
└── monitors               monitor definitions + last state, hash, result

chrome.storage.session     ← this browser session, unreadable from content scripts
├── api:recording          origins the recorder is armed for, max 8
└── api:surface            per origin, the merged routes: names and types, no values
```

Recorded API traffic lives in `session` for two reasons: it is not readable from a content
script, and it is gone when the browser closes. Recording is never restored on startup —
`initApi()` clears the list and drops the registration, so the recorder can only ever be
running because you switched it on in this session.

The pet writes on a one-minute alarm, so its state must survive worker eviction between
every tick. `petRuntime.lastTick` is what makes that safe: vitals advance by the elapsed
wall-clock time (capped at six minutes) rather than by tick count, so a worker that slept
through twenty minutes does not silently forgive twenty minutes of open tabs. The same
record holds `session`, the unbroken screen-time clock, which only a five-minute absence
resets.

Cache keys are `djb2(url + a prefix of the page text)` — cheap, and text-sensitive so an
edited page re-analyses rather than serving a stale verdict. The prefix is 2,000 characters
for claims and rewrites, 1,500 for summaries.

The 6-hour TTL is why the extension keeps working after you remove your API key: cached
pages still render. That surprised the test suite before it cleared storage between runs.

---

## Service worker lifecycle

MV3 workers are **not** long-lived. Chrome stops them after roughly 30 seconds idle, so
nothing may be kept in memory between calls.

```
  ┌──────────┐  message / alarm / context menu / notification click
  │ STOPPED  ├──────────────────────────────────────────────► ┌─────────┐
  └──────────┘                                                │ RUNNING │
       ▲                                                      └────┬────┘
       └─────────────────── ~30s idle ─────────────────────────────┘
```

Consequences the code has to respect, and does:

- **All state goes to `chrome.storage`**, never module-level variables. Monitors, graph and
  cache would otherwise vanish mid-session.
- **`chrome.alarms`, not `setInterval`.** A timer dies with the worker; an alarm wakes it.
- **Listeners register at the top level**, synchronously on load. Registering inside a
  callback means the event is missed on a cold start.
- The request queue in `llm.ts` serialises calls *within* one wake, which is enough to stay
  under per-minute rate limits.

---

## Build pipeline

```
  src/background/index.ts ─┐
  src/background/*.ts      ├─ esbuild ─► dist/background.js   (ESM, module worker)
  src/lib/*.ts  ───────────┘

  src/content/index.ts ────┐
  src/content/*.ts         ├─ esbuild ─► dist/content.js      (IIFE — content
  src/lib/*.ts  ───────────┘                                   scripts can't be modules)

  src/sidepanel/*.ts ──────┬─ esbuild ─► dist/sidepanel.js    (ESM)
  src/lib/*.ts  ───────────┘

  src/content/recorder.ts ─┬─ esbuild ─► dist/recorder.js     (IIFE — injected into
  src/lib/shape.ts  ───────┘                                   the page's MAIN world)

  manifest.json, *.css, *.html, icons/  ──── copied verbatim ────► dist/
```

esbuild only strips types — it never type-checks. `npm run build` runs `tsc --noEmit`
first so a type error cannot reach `dist/`.

`src/lib/` is bundled into all three outputs. That duplication is deliberate: the worker,
the page and the panel are separate JavaScript worlds and cannot share an import.

`dist/` is wiped on every build, so stale files never linger. It's gitignored — clone the
repo elsewhere and you need `npm install && npm run build` before the extension will load.

---

## Trust boundaries

```
        ┌───────────────────────────────────────────────────────────┐
        │  UNTRUSTED — the web page                                 │
        │  Its JS cannot see our code, our variables, or the key.   │
        └───────────────────────────────────────────────────────────┘
                                   │  DOM text only, capped at 12k chars
                                   ▼
        ┌───────────────────────────────────────────────────────────┐
        │  SEMI-TRUSTED — content script (isolated world)           │
        │  Holds no credentials. Can only ask the worker to act.    │
        └───────────────────────────────────────────────────────────┘
                                   │  structured messages
                                   ▼
        ┌───────────────────────────────────────────────────────────┐
        │  TRUSTED — service worker                                 │
        │  ★ Reads the API key. Makes every outbound request.       │
        └───────────────────────────────────────────────────────────┘
                                   │  HTTPS, key in x-goog-api-key header
                                   ▼
        ┌───────────────────────────────────────────────────────────┐
        │  EXTERNAL — your chosen LLM provider                      │
        └───────────────────────────────────────────────────────────┘
```

**What leaves your machine:** the extracted article text (≤12,000 chars), the page title
and URL, and — for the bridge — your selected text. Nothing else. Not cookies, not form
fields, not the full DOM.

**When it leaves:** only on an action you take — opening the rail, selecting text,
rewriting, adding to the graph, or a monitor whose page changed. There are two exceptions,
both a single checkbox in Settings:

- **Ambient mode**, off by default, auto-opens the rail on article-like pages and therefore
  auto-sends. That's the trade-off you accept by enabling it.
- **DeepWiki links**, on by default, sends `owner/repo` — and nothing else, no page content —
  to `deepwiki.com` when you land on a GitHub repo, to find out whether a wiki exists. The
  response HTML is pattern-matched for one marker and discarded; it is never parsed or
  rendered.

**The key** is written by the settings form, stored in `chrome.storage.sync`, and read only
by the service worker. It is sent as a header, never a query parameter, so it can't end up
in server logs, referrers or browser history.

Rendered model output is never inserted as raw HTML. The Markdown renderer escapes first,
then applies a small subset of formatting, so a prompt-injected `<script>` in a rewritten
article stays inert text. There's a test for exactly that.

### The API inspector's boundary

The recorder is the one piece of our code that runs *inside* the page, in the MAIN world,
because that is the only place `fetch`, `XMLHttpRequest` and `WebSocket` can be wrapped. It
is therefore treated as untrusted, and two rules keep that safe:

**It captures no values.** Bodies are turned into a shape — key names and JSON types — in
the page, and the text is dropped there. Header names are kept, header values never read.
Query parameter names are kept, values dropped. Identifier-looking path segments collapse
to `{id}`. So there is no request in which a token, a cookie or a row of personal data
could reach storage or the model; the export is derived from names and types alone.

**A page cannot point the recorder elsewhere.** The origin is taken from the sender the
browser reports, never from the message. Only our own extension pages may name an origin,
and it must parse as a bare `http(s)` origin with no wildcard, because that string becomes
a match pattern. Everything arriving over the `postMessage` bridge is rate limited and
rebuilt field by field in the worker before it is merged.

```
   MAIN world              ISOLATED world           SERVICE WORKER
   recorder.js             content.js               background.js
   ───────────             ──────────               ─────────────
   fetch/XHR/WS
     │ shape, drop text
     ▼
   postMessage ─────────►  same-origin check   ──►  origin from sender,
   (names + types)         rate limit               coerce every field,
                                                    merge into the surface
```
