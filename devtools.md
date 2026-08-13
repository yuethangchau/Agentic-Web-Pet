# DevTools-class features: assessed, and what shipped

Each idea below, checked against what an MV3 extension can actually do.

| | Meaning |
|---|---|
| ✅ | Shipped |
| ◐ | Shipped in part — the rest was cut, for a stated reason |
| ✗ | Not shipped |

Everything ticked is the **API Inspector**: `src/content/recorder.ts`,
`src/content/api.ts`, `src/background/api.ts`, `src/lib/shape.ts`,
`src/sidepanel/api-view.ts`. No new permissions were needed.

---

## ✗ Heap Snapshot & Memory Analysis

> Agents programmatically capture, compare, and parse heap snapshots to identify detached
> DOM nodes and memory leaks in real time.

Heap snapshots are only reachable through `chrome.debugger`
(`HeapProfiler.takeHeapSnapshot`). That permission is a blank cheque over the whole
browser and pins a "…is debugging this browser" banner to every tab. Snapshots also arrive
as hundreds of megabytes of chunked JSON needing a graph walk to find detached nodes — a
large feature paid for with the extension's entire security story.

---

## ✅ Network & Payload Inspection

> AI inspects live HTTP headers, payloads, and WebSocket frames to auto-generate
> TypeScript types, OpenAPI schemas, or mock server handlers.

Shipped without `chrome.debugger`: a MAIN-world script wraps `fetch`, `XMLHttpRequest` and
`WebSocket`. Rail → **API** → Record, or side panel → **API**.

Generates TypeScript interfaces and OpenAPI 3.1. **Mock handlers were not done** — the
OpenAPI document already feeds Prism, MSW and friends, so a fourth emitter is duplication.

One deliberate constraint, and the reason this is safe: **no values are captured, ever.**
Bodies become a *shape* — key names and JSON types — inside the page, and the text is
dropped there. Header names kept, header values never read. Query parameter names kept,
values dropped. Id-like path segments collapse to `{id}`. Types and specs need only names
and types, so no token, cookie or personal record can reach storage or the model.

---

## ✗ Performance Trace Analysis

> Agents initiate performance profiles during specific user interactions and analyze trace
> events to diagnose main-thread bottlenecks or layout thrashing.

Real trace events need `chrome.debugger` (`Tracing` domain) — same objection as heap
snapshots. A permission-free subset is genuinely feasible (`PerformanceObserver` on
`longtask`, `layout-shift`, `event`, LCP), which would cover main-thread bottlenecks but
not layout thrashing, since that needs forced-reflow instrumentation. Worth doing; scoped
out of this pass.

---

## ✅ Automated OpenAPI Specs

> An agentic extension monitors Network tab traffic while you click through an external
> site, automatically generating a typed OpenAPI spec, Python client, or TypeScript SDK for
> those private endpoints.

Record, click through the site, then **Copy OpenAPI** / **Copy types** / **Download**, per
API host.

Schemas are inferred locally and deterministically — repeated calls merge, fields absent
from some samples become optional, `null` widens to nullable. That costs **zero LLM
requests**, which matters on a free tier.

**Python client not done.** The OpenAPI document is the input to `openapi-python-client`
and `openapi-generator`; hand-rolling a second generator inside a browser extension is not
worth the maintenance.

---

## ◐ Shared Route Graphs

> Rather than running heavy browser automation to scrape a site, future AI agents can call
> the discovered internal REST/GraphQL endpoints directly.

Capture and export shipped; **sharing deliberately not**. The route graph is built and
exports cleanly, so an agent can call the endpoints directly instead of driving a browser.

Uploading captured route graphs would turn a local inspector into a service that collects
other people's private endpoints, and would need somewhere to put them. Recorded traffic
instead lives in `chrome.storage.session`: unreadable from content scripts, gone when the
browser closes, never restored on startup.

GraphQL is detected and tagged, but all operations on one `/graphql` route currently
collapse into a single endpoint, because telling them apart means keeping `operationName`
— a *value*, and the no-values rule is what makes the feature safe.

---

## ◐ Traffic Pattern Decoding

> Hooks into WebSocket frames and `fetch()` interceptors. Decodes binary protocols
> (Protobuf, MessagePack) or obfuscated JSON payloads, explaining the underlying protocol
> flow in plain language.

Hooks and plain-language explanation shipped. WebSocket frames are captured in both
directions and merged into the route map. Side panel → **Explain** describes the API's
organisation, likely call sequences, pagination and id conventions — reading only the
value-free outline.

**Binary decoding not done.** Protobuf without a `.proto` yields field numbers and wire
types, not names, so there is little to recover; MessagePack is tractable but rare. Binary
frames are skipped rather than half-decoded.

---

## ◐ Authentication Flow Reconstruction

> Agents trace header propagation (Bearer tokens, CSRF tokens, session cookies) across
> multi-step logins to document how the external app authenticates requests.

*Which* routes authenticate, and how, is shipped. `authorization`, `cookie`, `x-api-key`,
`x-csrf-token` and friends are recorded per route as **names**, shown as a lock in the
rail, and summarised by **Explain**.

**Tracing token values across a login was not built, and won't be.** Following propagation
means capturing the credentials themselves and holding them long enough to correlate. That
is a credential collector, whatever the UI calls it. Header names answer "how does this
authenticate" without ever holding a secret.

---

## ✗ Exposed Credential & Key Scanning

> Scan network traffic and embedded JS bundles on external sites for accidentally exposed
> public keys, hardcoded environment variables, or unsecured endpoints.

Pointed at your own property this is a security audit; pointed at "SaaS tools and
competitors" — as the brief frames it — it is reconnaissance tooling that finds and stores
other people's live secrets. It also directly contradicts the no-values rule the rest of
the inspector is built on.

The defensible version is buildable on request: your own origins only, findings masked to
a prefix, never persisted, never sent to the model.

---

## ✗ Third-Party Script & Data Leak Analysis

> Passively catalogs every external tracking pixel, dynamic script injection, and
> third-party vendor embedded in a site.

Not shipped, though partly implied: recorded routes are grouped by host, so third-party
API calls made during a session already appear separately from first-party ones.

A proper catalogue is the cheapest remaining item — `PerformanceObserver` on `resource`
entries plus a walk of `<script src>`, grouped by registrable domain, with the model naming
the vendor. No new permissions, no page-world code, roughly 200 lines. This is the one I'd
build next.

---

## Summary

| Feature | Status |
|---|---|
| Heap Snapshot & Memory Analysis | ✗ needs `chrome.debugger` |
| Network & Payload Inspection | ✅ |
| Performance Trace Analysis | ✗ needs `chrome.debugger` for real traces |
| Automated OpenAPI Specs | ✅ |
| Shared Route Graphs | ◐ capture + export, no sharing |
| Traffic Pattern Decoding | ◐ JSON yes, binary no |
| Authentication Flow Reconstruction | ◐ header names, never values |
| Exposed Credential & Key Scanning | ✗ declined as specified |
| Third-Party Script & Data Leak Analysis | ✗ best next candidate |

The two hard blockers are the same one: heap snapshots and real performance traces both
require `chrome.debugger`, which cannot be justified alongside an `<all_urls>` content
script. Both are viable as a separate, explicitly opt-in build.

See `ARCHITECTURE.md` → *Trust boundaries* → *The API inspector's boundary* for the capture
rules and the sender-origin check.
