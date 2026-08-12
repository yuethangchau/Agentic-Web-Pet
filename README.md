# Agentic Web Companion

A Chrome/Edge (Manifest V3) extension that layers an AI agent over the pages you already
read: ambient fact-checking with source lineage, cross-site context bridging, in-situ
content rewriting, background price/stock monitors, and a cross-tab research graph.

No frameworks, no telemetry, no backend. ~2,000 lines of vanilla JS bundled with esbuild.
Your API key lives in `chrome.storage.sync` and is only ever read by the background
service worker — page scripts never see it.

📐 [**ARCHITECTURE.md**](ARCHITECTURE.md) — diagrams of the execution contexts, message
flow, storage layout and trust boundaries.
🗺️ [**ROADMAP.md**](ROADMAP.md) — known limitations, planned optimisations, and what's
deliberately out of scope.

---

## Quick start

```bash
npm install
npm run build      # outputs dist/
```

Then load it:

1. Open `chrome://extensions` (or `edge://extensions`)
2. Enable **Developer mode**
3. Click **Load unpacked** and select the `dist/` folder
4. Click the extension icon to open the side panel, go to **Settings**, paste an API key, hit **Save**

> **Chrome 137+** ignores `--load-extension` on the command line, but **Load unpacked** in
> the UI still works normally. This only affects automated testing, not everyday use.

### Getting a free API key

| Provider | Where | Free tier | Suggested model |
|---|---|---|---|
| **Google Gemini** (default) | [aistudio.google.com/apikey](https://aistudio.google.com/apikey) | Free of charge; daily caps vary by model | `gemini-3.5-flash-lite` |
| Groq | [console.groq.com/keys](https://console.groq.com/keys) | Fast, free tier | `llama-3.3-70b-versatile` |
| OpenRouter | [openrouter.ai/keys](https://openrouter.ai/keys) | Free models available | any `:free` model |
| Ollama (local) | run `ollama serve` | Unlimited, local | `llama3.1` |

**Which Gemini model?** The default is `gemini-3.5-flash-lite` — the fastest, lowest-cost
model in the 3.5 family. It's chosen for **throughput**, because free-tier daily request
caps are much tighter on frontier models, and this extension makes a request per page you
analyse. Flash-Lite is documented as strong at exactly the work here: structured JSON
extraction, document parsing and high-volume processing.

Switch to `gemini-3.6-flash` if you want deeper reasoning on fact-checking and
cross-source synthesis, and you're comfortable with a lower daily cap (or you're on a paid
tier). It's a one-field change in Settings. `gemini-3.5-flash` sits in between.

> **Check your actual limits.** Google no longer publishes per-model free-tier request
> caps in the docs — they're account-specific and shown at
> [aistudio.google.com/rate-limit](https://aistudio.google.com/rate-limit). Check there
> before picking a model.

Verified live: `gemini-3.5-flash-lite`, `gemini-3.6-flash` and `gemini-3.5-flash` all
work. `gemini-2.0-flash` has been **shut down** and `gemini-2.5-flash` is **no longer
available to new users** — both return 404.

### How much quota does it actually use?

| Action | Requests |
|---|---|
| Fact-check a page | 1, then cached 6h |
| Rewrite a page | 1 per mode, then cached 6h |
| Cross-reference / Explain a selection | 1 |
| Explain highlighted code | 1, then cached 6h |
| Capture open tabs | 1 per tab, cached 24h |
| Synthesize the research graph | 1 |
| **Monitor check** | **0 if the page is unchanged**, 1 if it changed |

Monitors are the only thing that runs on its own, so they're built to be cheap: each check
fingerprints the fetched page and **skips the model entirely** when nothing moved, which is
the common case. A monitor watching a stable price page costs nothing per day. Everything
else only runs when you ask for it.

If you do hit a cap, the error in the panel says so explicitly and suggests switching
model, rather than showing a raw HTTP error.

For anything other than Gemini, choose **OpenAI-compatible** as the provider and set the
base URL:

- Groq → `https://api.groq.com/openai/v1`
- OpenRouter → `https://openrouter.ai/api/v1`
- Ollama → `http://localhost:11434/v1`

Use **Test connection** in Settings to confirm it works.

---

## Features

### 1. Ambient fact-checker & source lineage

Press **Alt+Shift+A** (or click the ◈ launcher at the bottom-right of any page) to open the
side rail. The agent extracts the page's load-bearing claims and rates each one:

| Verdict | Meaning |
|---|---|
| ✓ Supported | Matches well-established primary sources |
| ≠ Contested | Genuine disagreement exists |
| ! Unsupported | No evidence found for it |
| ~ Opinion | Not a factual claim |

Each claim shows a confidence score, a one-line rationale, and named sources (paper,
dataset, docs, standard, news). Below the claims, a **source lineage graph** maps sources on
the left to claims on the right, with edges for `cites` / `derives` / `restates` /
`contradicts`.

Turn on **ambient mode** in Settings to have the rail open itself automatically on article
pages, optionally limited to specific domains.

### 2. Inline trust ratings

When **inline badges** is enabled (default), the agent locates each claim's source sentence
in the DOM, underlines it in the verdict colour, and appends a small confidence badge.
Hovering shows the rationale and sources; clicking scrolls the rail to that claim.
"Clear highlights" removes them without reloading.

### 3. Cross-site context bridge

Select any text — a bug report, a spec paragraph, an error message — and a floating action
bar appears:

- **⇄ Cross-reference** — the agent works out what you're looking for and generates
  tool-specific search queries for GitHub, Jira, Notion and Figma. One click opens the
  right search in a new tab. It also drafts a ticket-ready note you can copy with the
  source URL and quote attached.
- **✎ Explain** — a technical explanation of just the selection, rendered inline.
- **‹› Explain code** — replaces **✎ Explain** when the selection is code. See below.

You can also right-click a selection → **Cross-reference with my tools**.

Connectors are plain URL templates in Settings, where `{q}` is replaced by the generated
query — so you can point them at your own Jira instance, a private Notion workspace, or
anything else with a search URL. Tools with no template fall back to a web search.

### 3b. Code review companion (GitHub)

Highlight a few lines in a GitHub file, a PR diff, or a fenced code block in a comment, and
the action bar offers **‹› Explain code**. Instead of copying the snippet into a chat model
and losing all its context, the extension reads the context off the page for you:

| Picked up automatically | From |
|---|---|
| File path and language | `data-tagsearch-path` / `data-tagsearch-lang`, or the URL |
| Line range | The line-number cells, so the answer cites `src/lib/llm.ts:88-104` |
| `+` / `-` markers | Diff rows, so a review of a change reads as a change |
| ±20 surrounding lines | The same file, as context the model may read but must not explain |

The answer is deliberately small: one sentence on what the code does, up to five steps in
execution order, and up to three **Worth a look** notes — a bug, an edge case, or a
question worth raising on the PR. Whole lines are always sent, never the exact characters
you dragged over, because half a line explains nothing. Selections are capped at 400 lines
and 6,000 characters, and each result is cached for 6 hours.

This works on any site for text inside `<pre>` or `<code>`; the line numbers and diff
markers are the GitHub-specific part.

**DeepWiki links.** When you land on a `github.com/owner/repo` page, the worker asks
[deepwiki.com](https://deepwiki.com) whether that repo already has a generated wiki. If it
does, a small chip appears above the ◈ launcher — one click opens it, ✕ hides it for that
repo. Nothing appears when the repo isn't indexed. Only `owner/repo` is sent, the answer is
cached (7 days for a hit, 1 day for a miss), and the whole lookup is one checkbox away from
off in Settings.

### 4. Semantic Web Tailor (in-situ rewriting)

The **Tailor** tab rewrites the current article in place, replacing the DOM content while
keeping the original recoverable:

| Mode | What you get |
|---|---|
| Explain like I'm a developer | Marketing fluff → concrete specs, limits, auth model, and a code snippet |
| Executive mode | Bottom line, what happened, why it matters, risks, what to watch |
| Explain simply | Plain language with concrete analogies |
| 60-second read | ≤8 bullets keeping every number, name and date |

A banner at the top of the rewritten content offers **Restore original** at any time.

### 5. Proactive price & stock monitor

Right-click any page → **Monitor this page…**, or use the **Monitors** tab in the side
panel. Describe the trigger in plain English:

> "Alert me when the price drops below $80 or it's back in stock, but only if shipping is
> under 3 days."

The background worker re-checks on a `chrome.alarms` schedule (minimum 15 minutes). Each
check fetches the page and fingerprints it; if nothing changed, it stops there and **costs
no API request at all**. When the page does change, one request extracts the structured
state (title, price, currency, stock, shipping days) and decides whether your condition is
met. You get a desktop notification only when the condition fires **and** the state
actually changed — clicking it opens the page.

If a tab is already open on that URL, its live DOM is read directly; otherwise the page is
fetched. The dashboard shows current price, stock, shipping and the last check time, with
a **Check now** button.

### 6. Cross-tab synthesis & research graph

The **Research graph** tab in the side panel:

- **Capture open tabs** summarises up to 10 open tabs in the current window and adds them
  as sources.
- **Synthesize** builds a concept map across the sources and returns:
  - a graph of concepts with `supports` / `contradicts` / `refines` / `related` edges
  - explicit **contradictions**, showing each source's stance side by side
  - a **comparison matrix** across the dimensions that actually differ
  - **open questions** none of the sources answer

You can also add the current page from the rail's **Tools** tab or via right-click → **Add
page to research graph**.

---

### 7. Byte and Gugu, the habit-powered virtual pets

A 3D companion lives on the toolbar button and in the **Pet** tab. Its health is a pure
function of your digital habits — nothing can be topped up directly, so the only way to
make it better is to change what drains it.

| Stat | Goes up when | Goes down when |
|---|---|---|
| **Energy** | Your open-tab count is inside the budget | Every tab past the budget, all day long |
| **Focus** | You're on a site you marked as work | Distraction sites, at double the rate once a session passes 12 unbroken minutes |
| **Kempt** | No tabs have gone stale | Tabs sit untouched for 8+ hours — the pet visibly grows smudges and attracts flies |
| **Joy** | Tasks get checked off, or the agent does real work for you | Slowly, always; faster while doomscrolling |

Health is the weighted mean, and it drives everything you see: colour, posture, ear droop,
blink rate, a rain cloud when things are grim, and the face drawn onto the toolbar icon
(with the current health as its badge). The mood also shows through the antenna light — or
Gugu's hair clip — so it stays readable even when the pet is looking away.

**Two pets, two sets of stats.** *Byte* is a mint blob; *Gugu* is a chibi in a duck
kigurumi. Switch between them at the top of the Pet tab. Clutter is environmental so a mess
reaches both, but attention — focus, joy, xp, traits — only ever reaches the active one.
The pet you are not looking after naps: it recovers energy slowly and misses you a little.

**Tab Overload Guardian.** Past your budget the pet starts fidgeting; past double it paces
across the stage flinging sweat with an alarm over its head; past triple it keels over with
X eyes and stops responding until you tidy up.

**It reacts to where you are.** The active tab's domain puts it in costume and changes what
it says — a mortarboard on learning sites, a pirate hat while shopping, a chef's toque on
recipe blogs, a cyber visor on dev sites, reading glasses on the news. Open a research
paper and it falls asleep on you.

**It levels into something.** Time on each kind of site feeds a trait — Cyber, Chef, Wisdom
or Zen — and the leading one becomes the pet's title, from *Fresh Hatchling* up to
*Circuit Sprite* or *Kitchen Gremlin*.

**It paces you.** After two unbroken hours at the browser (configurable, 0 disables) it
curls up, nags, and won't settle until you log a break — which is also the only way to earn
Zen. Five minutes away from the browser resets the clock on its own.

**Three mini-games, any time.** **Play …** opens an arcade bar under the stage; the games run
on the pet's own 3D stage rather than over a web page.

| Game | How it plays |
|---|---|
| **Catch** | Berry treats pop up around the pet for 30 seconds. Tap each one before it fades. |
| **Feed** | Snacks fall from above; move your pointer to steer the pet under them. |
| **Copycat** | The three orbs flash a sequence. Click them back in order; one mistake ends the round. |

Winning cheers the pet up — joy, a little energy and xp — capped at six games a day so it
stays a treat rather than a way to farm a healthy pet.

- **Tidy stale tabs** closes every unpinned, non-audible tab untouched for 8+ hours — the
  only thing that restores *Kempt*. It always takes two clicks.
- **Tasks** are the pet's food. Checking one off is a full meal; so is running a
  fact-check or adding a source to the research graph.
- Poke the pet, or drag across the stage to look around it.

Turn the whole thing off with a single setting; the toolbar icon reverts to the static one.

---

## Settings reference

| Setting | Default | Notes |
|---|---|---|
| Provider | Gemini | Gemini, or any OpenAI-compatible `/chat/completions` endpoint |
| API key | — | Stored in `chrome.storage.sync`, read only by the service worker, sent as an `x-goog-api-key` header (never in a URL) |
| Model | `gemini-3.5-flash-lite` | Free-form; suggestions offered per provider |
| Base URL | — | Optional for both providers; blank uses the provider default |
| Ambient mode | off | Auto-open the rail on article-like pages |
| Ambient domains | all | Comma-separated suffixes, e.g. `arxiv.org, news.ycombinator.com` |
| Inline badges | on | Inject trust badges into the page DOM |
| DeepWiki links | on | Ask deepwiki.com whether the GitHub repo you're on has a generated wiki |
| Virtual pet | on | Track habits, and draw the pet onto the toolbar icon |
| Tab budget | 20 | Energy starts draining past this many open tabs; 2x means panic, 3x means fainting |
| Break reminder | 120 min | Unbroken screen time before the pet demands a stretch (0 disables) |
| Focus sites | 15 presets | Comma-separated suffixes that count as real work |
| Distraction sites | 12 presets | Comma-separated suffixes that drain focus |
| Connectors | GitHub / Notion / Figma preset | URL templates using `{q}` |

Results are cached in `chrome.storage.local` (6 hours for analyses and rewrites, 24 hours
for tab summaries) so revisiting a page costs nothing. Requests are serialised with a small
delay between them to stay inside free-tier rate limits.

**A note on the Gemini request format.** Google deprecated `temperature`, `top_p` and
`top_k` from Gemini 3.6 onwards — they're ignored today and will return a 400 in future
model generations — so the extension doesn't send them, and relies on system instructions
for determinism instead. Thinking level is left at each model's default. Requests are made
against `generateContent`, which Google confirms remains fully supported.

---

## Development

```bash
npm run build             # one-off build into dist/
npm run watch             # rebuild on change (reload the extension in the browser)
node smoke-extension.mjs  # end-to-end test in a real browser
```

`smoke-extension.mjs` launches a headless browser with the built extension, serves a test
article and **mock LLM endpoints for both providers**, then drives the real UI over the
DevTools protocol — covering the rail, inline badges, lineage graph, rewriting, the
selection bridge, monitors, synthesis, the dashboard, and the exact wire format sent to
Gemini. It runs completely offline and needs no API key.

It defaults to Edge (Chrome 137+ ignores `--load-extension`); override with
`AWC_BROWSER=<path to browser exe>`.

### Layout

```
manifest.json          MV3 manifest
tsconfig.json          strict type checking (tsc is a checker only; esbuild bundles)
build.mjs              esbuild build (ESM worker/panel, IIFE content script)
src/lib/
  types.ts             domain types shared by all execution contexts
  messages.ts          the background message protocol, typed end to end
  llm.ts               provider abstraction, request queue, JSON repair
  prompts.ts           every prompt, in one place
  store.ts             settings + TTL cache over chrome.storage
  extract.ts           readability-lite extraction (DOM and HTML-string variants)
  markdown.ts          escape-first Markdown → HTML
  errors.ts            unknown → message
src/background/
  index.ts             message router, context menus, commands, tab collection
  analysis.ts          claims, rewriting, bridging, summarising
  monitors.ts          alarm scheduling, state extraction, condition evaluation
  graph.ts             research-graph store and synthesis
  pet.ts               habit sampling and the vitals model
  pet-icon.ts          the pet's face, drawn into the toolbar icon
src/pet/
  math.ts              mat4 / vec3, just enough for one scene
  geometry.ts          procedural meshes: lathes, tubes, parametric patches
  renderer.ts          WebGL2 forward renderer (wrapped diffuse, rim, blobs, sprites)
  rig.ts               shared meshes, palettes, pose maths, costumes
  byte.ts              the blob character
  gugu.ts              the duck-kigurumi character
  games.ts             the three mini-games, rendering-free
  model.ts             species dispatch and mood blending
  scene.ts             render loop, particles, pointer tracking, game hit-testing
src/content/
  index.ts             entry point
  rail.ts              side rail (Facts / Tailor / Tools)
  selection.ts         floating selection action bar
  inline.ts            inline trust badges and highlights
  lineage.ts           source lineage SVG
  rewrite.ts           in-place DOM rewriting with restore
  ui.ts                shadow-DOM helpers and messaging
  content.css          all page-side and shadow-root styles
src/sidepanel/         dashboard: pet, research graph, monitors, settings
```

All UI is rendered inside shadow roots so page CSS cannot break it, and page CSS cannot be
broken by it. The only styles injected into the page itself are the inline badges,
highlight underlines and the rewritten-article container.

See [ARCHITECTURE.md](ARCHITECTURE.md) for how the four execution contexts fit together,
the full message protocol, and the storage layout.

### Adding a feature

1. Add the prompt to `src/lib/prompts.ts`
2. Add a function to a `src/background/*` module
3. Declare the payload and result in `Messages` in `src/lib/messages.ts`
4. Register it in the `handlers` map in `src/background/index.ts`
5. Call it from the UI with `bg('your:type', payload)` — fully typed at both ends

---

## Privacy & limitations

- Page text is sent to whichever LLM provider you configure, and nowhere else.
- Only the extracted article body is sent (capped at 12,000 characters), not the whole DOM.
- Nothing is sent until you actively open the rail, select text, or run an action —
  unless you enable ambient mode.
- The pet's habit tracking never leaves your machine and never reaches the model. It reads
  the active tab's **hostname** only — never the path, query or page content — and stores
  nothing but running counters in `chrome.storage.local`. Site categories are matched
  against a list shipped inside the extension; no lookup leaves the browser.
- Fact-checking reflects the model's knowledge; it does not perform live web retrieval.
  Treat verdicts as a prompt to look closer, not as ground truth. Citations are named
  conservatively and URLs are omitted when the model isn't confident.
- Long pages are truncated at 12,000 characters, so claims past that point aren't seen.
- Monitors work on server-rendered content and on pages you have open. Sites that render
  prices client-side may not extract cleanly unless a tab is open on them.

[ROADMAP.md](ROADMAP.md) covers what it would take to address each of these.
