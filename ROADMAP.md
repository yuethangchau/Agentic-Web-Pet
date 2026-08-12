# Roadmap

Ideas for where this could go next, with an honest read on whether each is worth doing.
Nothing here is required — the extension works as it stands.

Ordered roughly by value per unit of effort. Each item notes **impact** and **effort**, and
several end with a reason *not* to bother.

- [Known limitations](#known-limitations-worth-fixing-first)
- [Quota and cost](#quota-and-cost)
- [Responsiveness](#responsiveness)
- [Quality](#quality)
- [Features](#features)
- [Engineering](#engineering)
- [Deliberately not planned](#deliberately-not-planned)

---

## Known limitations worth fixing first

These are real weaknesses in what's shipped, not hypothetical improvements.

### 1. Fact-checking doesn't actually retrieve anything
**Impact: very high · Effort: medium**

The biggest honesty gap in the product. The agent judges claims from the model's training
knowledge and *names* sources it believes exist — it never fetches them. So a verdict is
really "does this match what the model remembers", and cited URLs are the model's best
guess.

Gemini supports **Grounding with Google Search** as a built-in tool, which would make the
citations real. Two catches: it isn't available on the free tier, and it costs per search
query beyond a monthly allowance. A reasonable design is an opt-in "verify with search"
button on individual claims rather than on every page — you spend a search only on the
claim you actually doubt.

Until then, the README caveat stands and should stay prominent.

### 2. Long pages get truncated silently
**Impact: medium · Effort: low**

Extraction caps at 12,000 characters. On a long investigative piece or a spec, everything
past the cap is invisible to the analysis, and the UI never says so. `extractPage` already
returns a `truncated` flag — it's simply not surfaced.

Minimum fix: show "analysed the first ~60% of this page" in the rail. Better fix: chunk
long articles, analyse each chunk, merge the claim lists. That costs more requests, so it
should be a per-page action rather than automatic.

### 3. Monitors break on JavaScript-rendered prices
**Impact: medium · Effort: medium**

When no tab is open on the URL, monitors do a plain `fetch()` and strip tags. Modern retail
sites render prices client-side, so the price often simply isn't in the HTML. When a tab
*is* open it reads the live DOM and works fine.

Options, in increasing order of complexity: detect a missing price and tell the user to keep
a tab open; open a background tab briefly to let it render; or use an offscreen document.
The first is honest and nearly free, and probably the right call.

### 4. No retry on transient failures
**Impact: medium · Effort: low**

A single 429 or 503 surfaces as an error and the action is lost. Free tiers rate-limit *per
minute* as well as per day, so a burst of two or three actions can trip a limit that would
clear in seconds.

Exponential backoff with two retries, plus respecting `Retry-After`, would make the whole
thing feel markedly more reliable. Pair it with a distinction between "per-minute limit,
retrying…" and "daily quota gone, switch model" — the current message can't tell them
apart.

---

## Quota and cost

### Skip pages with nothing to check
**Impact: high · Effort: low**

Plenty of pages have no factual claims worth verifying — a login screen, a dashboard, a
docs index. Right now opening the rail spends a request regardless.

A cheap local heuristic (word count, sentence count, ratio of numbers and proper nouns, no
`<article>` container) could catch the obvious cases and show "not much to check here"
without touching the API. Zero marginal cost, and on a 20-request daily cap it might double
the number of pages you actually get to analyse.

### Cross-page cache by content, not URL
**Impact: medium · Effort: low**

Cache keys are `url + first N chars`. The same article on `example.com/post`,
`example.com/post?utm_source=…` and an AMP mirror is analysed three times.

Hashing normalised body text alone — dropping the URL from the key — deduplicates those.
Risk is a false hit on templated pages that share boilerplate, which the text-length floor
mostly handles.

### Tiered model routing
**Impact: medium · Effort: low**

Not every call needs the same model. Tab summaries and monitor extraction are
structured-extraction work that Flash-Lite does well; claim analysis and synthesis benefit
from a stronger model. A `model` and a `modelFast` setting, with each call site declaring
which it wants, would let you spend the scarce quota where it shows.

### Show quota usage in the panel
**Impact: medium · Effort: low**

You currently have no idea how many requests you've spent today until something fails. A
local counter (requests today, by feature, reset at midnight Pacific to match Google) turns
an opaque limit into something you can manage. It's local bookkeeping — the API doesn't
report your remaining quota.

### Automatic fallback model
**Impact: medium · Effort: low**

On a 429 for the primary model, retry once with a configured fallback and tell the user it
happened. Turns a dead end into a degraded-but-working experience.

---

## Responsiveness

### Stream the rewrite
**Impact: high · Effort: medium**

Rewriting is the slowest action, and right now you stare at "Rewriting…" until the whole
article arrives. Both providers support SSE streaming. Rendering Markdown progressively
would make it *feel* several times faster without being any faster.

Worth doing for rewrites and Explain. Not worth it for the JSON endpoints — partial JSON
isn't renderable.

### Analyse before the rail opens
**Impact: medium · Effort: low**

In ambient mode the request only starts once the rail opens. Kicking it off as soon as the
page settles would have results ready by the time you look. Only sensible in ambient mode,
where you've already accepted automatic sending.

### Cache the extraction
**Impact: low · Effort: low**

`extractPage` walks and clones the DOM on every action. On a heavy page that's noticeable,
and switching tabs in the rail can redo it. Memoise per page load.

---

## Quality

### Let the model quote by offset, not by text
**Impact: medium · Effort: medium**

Inline badges work by finding the model's quoted sentence in the DOM. That's now
whitespace-tolerant with prefix fallback, but it still fails when a quote spans several
elements, and it was silently broken until live testing caught it.

Sending numbered sentences and asking the model to return sentence *indices* removes the
matching problem entirely. More prompt tokens, much higher reliability.

### Self-consistency for contested claims
**Impact: medium · Effort: low**

For claims the model marks contested with middling confidence, ask a second time at higher
thinking level and compare. Agreement raises confidence, disagreement flags genuine
uncertainty — which is more useful than a fabricated 0.6.

Costs an extra request per shaky claim, so it should be a button, not automatic.

### Explain what "confidence" means
**Impact: low · Effort: trivial**

The number is the model's self-reported confidence, which is not calibrated and shouldn't
be read as a probability. A tooltip saying so would prevent people trusting it more than
they should.

### Per-site extraction rules
**Impact: medium · Effort: medium**

The readability-lite scorer handles ordinary articles well and struggles on sites with
unusual markup. A small table of per-domain selectors, overridable by the user, would fix
the sites you personally read most.

---

## Features

### Export the research graph
**Impact: high · Effort: low**

The synthesis is genuinely useful and currently trapped in a panel. Export to Markdown
(with the matrix as a table), CSV, or an Obsidian-flavoured note with `[[wikilinks]]`
between concepts. Cheap to build, and it's what makes the feature part of a workflow
instead of a demo.

### Persistent research sessions
**Impact: medium · Effort: medium**

One global graph today; adding a page to a new topic pollutes the old one. Named sessions
you can switch between — "thesis", "vendor evaluation" — would fix that. Straightforward
once the storage layer is keyed by session.

### Real tool connectors
**Impact: medium · Effort: high**

The bridge generates search *URLs*. Actual API integration — reading matching GitHub issues
inline, creating a Jira ticket from the drafted note — is the obvious next step, and a large
one: OAuth per tool, token storage, per-tool response shapes. High value if you live in
those tools, but it roughly doubles the size of the project.

A cheaper 80% version: for GitHub only, hit the public search API and show the top three
issues inline. No auth needed for public repos.

### Follow-up questions in the rail
**Impact: medium · Effort: medium**

You can't ask anything about the page. A single-input "ask about this page" box, reusing the
extracted text, is a small addition that would markedly widen what the extension is good
for. Multi-turn history would need care given the worker's short lifetime.

### Keyboard navigation and screen-reader support
**Impact: medium · Effort: medium**

The rail is mouse-driven, the shadow DOM has no focus management, and there are no ARIA
roles on the tabs. Anyone navigating by keyboard can open the rail and then get stuck.
Worth doing before this is shared with other people.

---

## Engineering

### Unit tests for the pure functions
**Impact: medium · Effort: low**

The end-to-end suite is thorough but slow (a real browser, ~60s) and it can't easily probe
edge cases. `markdownToHtml`, `parseJSON`, `normalizeWithMap`, `htmlToText` and the claim
normaliser are all pure and trivially testable with `node:test`. Fast feedback where the
fiddly logic actually lives.

### CI
**Impact: medium · Effort: low**

Nothing runs the tests but you, and the browser-based suite needs a browser. Unit tests
would run anywhere; the E2E suite needs a headless browser in the runner image.

### Firefox support
**Impact: medium · Effort: medium**

Firefox supports MV3 but differs: `browser.*` promises, no `chrome.sidePanel` (it's
`sidebarAction`), different background semantics. A thin API shim plus a second manifest
would cover most of it. Only worth it if you want Firefox users.

### Web Store packaging
**Impact: low unless publishing · Effort: medium**

Needs a zip target, store listing, screenshots, a privacy policy, and a justification for
`<all_urls>` — that permission draws review scrutiny, so the "nothing is sent until you
act" argument needs to be stated clearly.

### Version the settings schema
**Impact: low · Effort: trivial**

Settings are merged against defaults, so new keys appear automatically, but a stale *value*
(like the retired `gemini-2.0-flash` default) sticks forever. A schema version with small
migrations would have fixed that model change for existing users automatically instead of
requiring a manual re-save.

---

## Deliberately not planned

Things that look like obvious improvements and aren't.

**Mini-games injected while pages load.** The games themselves ship, but they live in the
side panel where the extension already owns the surface. Triggering them from page loads
needs a content script that guesses "this page is slow" plus an interactive overlay on
somebody else's app, during the exact window when the page is about to take focus back. The
failure mode is a game appearing over a half-loaded banking form.

**A framework.** React or Svelte would add a build step, a runtime, and a bundle several
times the size, to render what is currently a few hundred lines of DOM calls. The UI isn't
complex enough to need reconciliation.

**Migrating to the Interactions API.** Google recommends it for new development, but
`generateContent` is confirmed fully supported and returns a simple response object.
Interactions returns a `steps` timeline that we'd have to walk to get the same string. It's
the right choice for agentic multi-turn work; this extension is single-shot request/response.

**A backend.** Proxying requests would hide the API key from the browser and enable shared
caching — at the cost of hosting, an auth system, and every user's page content passing
through someone else's server. Direct-to-provider keeps the privacy story simple: your text
goes to the model you chose and nowhere else.

**Embeddings for the research graph.** Semantically clustering sources sounds better than
asking the model to do it, but it means an embedding model, a vector store in IndexedDB,
and similarity tuning — to replace one prompt that already works at a dozen sources. It
would start to pay off in the hundreds.

**Reading full page HTML instead of extracted text.** More context for the model, but
several times the tokens, much of it navigation and boilerplate, and a worse privacy story.
The extractor exists precisely to avoid this.
