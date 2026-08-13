/**
 * End-to-end smoke test: loads the built extension into a real browser and
 * exercises the content-script UI + background message router.
 *
 *   npm run build && node smoke-extension.mjs
 *
 * Chrome 137+ ignores --load-extension, so Edge is used by default.
 * Override with AWC_BROWSER=<path to browser exe>.
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const BROWSER =
  process.env.AWC_BROWSER || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 8899;
const LLM_PORT = 8898;
const CDP_PORT = 9223;
const ext = resolve('dist');
const profile = mkdtempSync(join(tmpdir(), 'awc-'));
// Analyses are cached by URL, so each run uses unique URLs to guarantee a cold path.
const RUN = Date.now().toString(36);

const HTML = `<!doctype html><html><head><title>Rayleigh scattering explained</title></head><body><article>
<h1>Why the sky is blue</h1>
<p>Sunlight scatters off molecules in the atmosphere, and
   shorter   wavelengths scatter more strongly, which is why the daytime sky appears blue to observers on the ground.</p>
${Array.from({ length: 7 }, (_, i) => `<p>Paragraph ${i} â€” the atmosphere contains nitrogen and oxygen molecules far smaller than the wavelength of visible light, which makes Rayleigh scattering the dominant effect during daylight hours.</p>`).join('\n')}
</article></body></html>`;

// Mock OpenAI-compatible endpoint so the whole LLM path can be exercised offline.
const geminiRequests = [];
let monitorCalls = 0;
const MOCK_CLAIMS = {
  summary: 'Explains why the sky appears blue.',
  claims: [
    {
      claim: 'Shorter wavelengths scatter more strongly',
      quote: 'shorter wavelengths scatter more strongly',
      verdict: 'supported',
      confidence: 0.94,
      why: 'Standard Rayleigh scattering result.',
      sources: [{ title: 'Rayleigh, 1871', publisher: 'Phil. Mag.', url: 'https://example.org/rayleigh', kind: 'paper' }]
    },
    {
      claim: 'Rayleigh scattering dominates in daylight',
      quote: 'Rayleigh scattering the dominant effect during daylight hours',
      verdict: 'contested',
      confidence: 0.6,
      why: 'Mie scattering matters when aerosols are present.',
      sources: [{ title: 'Atmospheric Optics', publisher: 'NOAA', url: '', kind: 'docs' }]
    }
  ],
  lineage: [{ from: 'Rayleigh, 1871', to: 'Shorter wavelengths scatter more strongly', relation: 'cites' }]
};

const llm = createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    const prompt = body;

    // Gemini path: assert the request shape matches the current API contract.
    if (req.url.includes(':generateContent')) {
      const parsed = JSON.parse(body || '{}');
      geminiRequests.push({
        url: req.url,
        hasKeyHeader: !!req.headers['x-goog-api-key'],
        keyInUrl: /[?&]key=/.test(req.url),
        config: parsed.generationConfig || {},
        lastRole: parsed.contents?.[parsed.contents.length - 1]?.role,
        hasSystem: !!parsed.systemInstruction
      });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ candidates: [{ content: { parts: [{ text: '# Gemini OK' }] } }] }));
      return;
    }

    let content = '# Rewritten\n\n- The sky is blue because of **Rayleigh scattering**.\n\n```js\nconst why = "shorter wavelengths scatter more";\n```';
    if (prompt.includes('load-bearing factual claims')) content = JSON.stringify(MOCK_CLAIMS);
    else if (prompt.includes('WATCH CONDITION')) {
      monitorCalls++;
      content = JSON.stringify({
        state: { title: 'Widget', price: 79.5, currency: '$', inStock: true, shippingDays: 2, notes: 'on sale' },
        met: true,
        reason: 'Price fell below $80 with 2-day shipping.',
        headline: 'Widget is $79.50'
      });
    } else if (prompt.includes('synthesise multiple sources')) {
      content = JSON.stringify({
        topic: 'Sky colour',
        concepts: [
          { id: 'rayleigh', label: 'Rayleigh scattering', sources: [1] },
          { id: 'mie', label: 'Mie scattering', sources: [2] }
        ],
        edges: [{ from: 'rayleigh', to: 'mie', relation: 'contradicts' }],
        contradictions: [
          { claim: 'Dominant scattering mechanism', positions: [{ source: 1, stance: 'Rayleigh' }, { source: 2, stance: 'Mie in haze' }] }
        ],
        matrix: {
          dimensions: ['Mechanism', 'Conditions'],
          rows: [
            { source: 1, title: 'Sky blue', cells: ['Rayleigh', 'Clear air'] },
            { source: 2, title: 'Haze', cells: ['Mie', 'Aerosols'] }
          ]
        },
        gaps: ['No measurements provided']
      });
    }
    else if (prompt.includes('tool-ready search intents')) {
      content = JSON.stringify({
        intent: 'Find the scattering implementation',
        entities: ['Rayleigh'],
        note: 'Sky colour is wavelength dependent scattering.',
        queries: [{ tool: 'GitHub', query: 'rayleigh scattering', why: 'code refs' }]
      });
    } else if (prompt.includes('Summarise this page')) {
      content = JSON.stringify({ summary: 'Why the sky is blue.', points: ['Rayleigh scattering'], topics: ['optics'] });
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ choices: [{ message: { content } }] }));
  });
});
await new Promise((r) => llm.listen(LLM_PORT, '127.0.0.1', r));

const server = createServer((_q, res) => {
  res.writeHead(200, { 'Content-Type': 'text/html' });
  res.end(HTML);
});
await new Promise((r) => server.listen(PORT, '127.0.0.1', r));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Edge reuses a running instance, which would leave a stale copy of the extension loaded.
function killStaleBrowsers() {
  return new Promise((res) => {
    const ps = spawn(
      'powershell',
      [
        '-NoProfile',
        '-Command',
        "Get-CimInstance Win32_Process -Filter \"Name='msedge.exe' OR Name='chrome.exe'\" | Where-Object { $_.CommandLine -like '*--load-extension*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }"
      ],
      { stdio: 'ignore' }
    );
    ps.on('exit', res);
    ps.on('error', res);
  });
}

const cdpAlive = () =>
  fetch(`http://127.0.0.1:${CDP_PORT}/json/version`).then(
    () => true,
    () => false
  );

// Kill first, then wait for the port to actually free up. If a dying browser still owns
// the port when we spawn, the new process silently attaches to it and inherits its state.
await killStaleBrowsers();
let portFree = false;
for (let i = 0; i < 30; i++) {
  if (!(await cdpAlive())) {
    portFree = true;
    break;
  }
  await sleep(500);
}
if (!portFree) {
  console.log(`FAIL harness :: port ${CDP_PORT} is still in use by another browser`);
  server.close();
  llm.close();
  process.exit(1);
}

const proc = spawn(
  BROWSER,
  [
    '--headless=new',
    `--remote-debugging-port=${CDP_PORT}`,
    `--user-data-dir=${profile}`,
    `--load-extension=${ext}`,
    '--no-first-run',
    '--no-default-browser-check',
    'about:blank'
  ],
  { stdio: 'ignore' }
);

const list = async () => (await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`)).json();

let ok = true;
const check = (name, cond, extra = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${extra ? ' :: ' + extra : ''}`);
  if (!cond) ok = false;
};

function connect(url) {
  const ws = new WebSocket(url);
  let id = 0;
  const pending = new Map();
  const ready = new Promise((res, rej) => {
    ws.onopen = res;
    ws.onerror = rej;
  });
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) {
      pending.get(m.id)(m);
      pending.delete(m.id);
    }
  };
  return {
    ready,
    close: () => ws.close(),
    send(method, params = {}) {
      const i = ++id;
      return new Promise((res) => {
        pending.set(i, res);
        ws.send(JSON.stringify({ id: i, method, params }));
      });
    }
  };
}

/* ------------------------------------------------------------------ *
 *  Phases. Extension state is set explicitly before each assertion so
 *  the run does not depend on a pristine browser profile.
 * ------------------------------------------------------------------ */

let sw = null;
let extOrigin = '';

async function findServiceWorker() {
  for (let attempt = 0; attempt < 15; attempt++) {
    for (const candidate of (await list()).filter((t) => t.type === 'service_worker')) {
      const probe = connect(candidate.webSocketDebuggerUrl);
      try {
        await probe.ready;
        const r = await probe.send('Runtime.evaluate', {
          expression: 'chrome.runtime.getManifest().name + "|" + chrome.runtime.id',
          returnByValue: true
        });
        const [name, id] = String(r.result?.result?.value || '').split('|');
        if (name === 'Agentic Web Companion') {
          extOrigin = `chrome-extension://${id}`;
          return candidate;
        }
      } catch { /* not inspectable */ } finally {
        probe.close();
      }
    }
    await sleep(1000);
  }
  return null;
}

/** Opens an extension page we can use as an in-extension scripting context. */
async function openHarnessPanel() {
  await fetch(`http://127.0.0.1:${CDP_PORT}/json/new?${extOrigin}/sidepanel.html`, { method: 'PUT' });
  for (let i = 0; i < 20; i++) {
    await sleep(400);
    const t = (await list()).find((x) => x.url === `${extOrigin}/sidepanel.html`);
    if (t) {
      const panel = connect(t.webSocketDebuggerUrl);
      await panel.ready;
      return {
        target: t,
        close: () => panel.close(),
        async eval(expression) {
          const r = await panel.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
          if (r.result?.exceptionDetails) {
            throw new Error(r.result.exceptionDetails.exception?.description || 'eval error');
          }
          return r.result?.result?.value;
        },
        call(payload) {
          return this.eval(`chrome.runtime.sendMessage(${JSON.stringify(payload)}).then(r => JSON.stringify(r))`);
        }
      };
    }
  }
  return null;
}

async function openTestPage(query) {
  const url = `http://127.0.0.1:${PORT}/?${query}`;
  await fetch(`http://127.0.0.1:${CDP_PORT}/json/new?${encodeURI(url)}`, { method: 'PUT' });
  for (let i = 0; i < 20; i++) {
    await sleep(400);
    const t = (await list()).find((x) => x.url.includes(query));
    if (!t) continue;
    const page = connect(t.webSocketDebuggerUrl);
    await page.ready;
    const api = {
      close: () => page.close(),
      async eval(expression) {
        const r = await page.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
        if (r.result?.exceptionDetails) {
          throw new Error(r.result.exceptionDetails.exception?.description || 'eval error');
        }
        return r.result?.result?.value;
      },
      rail: 'document.getElementById("awc-rail-host").shadowRoot',
      async waitFor(expression, tries = 24) {
        for (let n = 0; n < tries; n++) {
          if (await api.eval(expression).catch(() => false)) return true;
          await sleep(500);
        }
        return false;
      }
    };
    if (await api.waitFor('!!document.getElementById("awc-rail-host")')) return api;
    api.close();
  }
  return null;
}

try {
  for (let i = 0; i < 30; i++) {
    await sleep(500);
    try {
      if ((await list()).length) break;
    } catch { /* browser still starting */ }
  }

  sw = await findServiceWorker();
  check('extension service worker registered', !!sw, extOrigin);
  if (!sw) throw new Error('extension not loaded');

  // The browser profile is not reliably fresh (Edge reuses running instances), and
  // analyses are cached in storage.local, so clear it to assert cold-start behaviour.
  const reset = connect(sw.webSocketDebuggerUrl);
  await reset.ready;
  await reset.send('Runtime.evaluate', {
    expression: 'Promise.all([chrome.storage.local.clear(), chrome.alarms.clearAll()])',
    awaitPromise: true
  });
  reset.close();

  /* ---- phase 1: no API key configured ---- */

  let panel = await openHarnessPanel();
  check('side panel page loads', !!panel);
  if (!panel) throw new Error('side panel unavailable');

  await panel.call({ type: 'graph:clear' });
  const blank = await panel.call({
    type: 'settings:set',
    patch: { provider: 'gemini', apiKey: '', baseUrl: '', model: 'gemini-3.6-flash' }
  });
  check('router: settings:set round-trips', /"apiKey":""/.test(blank || ''), String(blank).slice(0, 120));
  check('router: settings:get', /"ok":true/.test((await panel.call({ type: 'settings:get' })) || ''));
  check('router: monitors:list', /"ok":true/.test((await panel.call({ type: 'monitors:list' })) || ''));
  check(
    'router surfaces errors cleanly',
    /"ok":false/.test((await panel.call({ type: 'graph:synthesize' })) || '')
  );
  panel.close();

  let page = await openTestPage(`phase=1-${RUN}`);
  check('content script injected', !!page);
  if (page) {
    check('launcher rendered in shadow DOM', await page.eval(`!!${page.rail}.querySelector(".awc-launcher")`));
    check('shadow stylesheet linked', await page.eval(`!!${page.rail}.querySelector('link[href$="content.css"]')`));
    check('selection host is lazy', await page.eval('!document.getElementById("awc-sel-host")'));

    await page.eval(`${page.rail}.querySelector(".awc-launcher").click()`);
    check('rail opens', await page.waitFor(`${page.rail}.querySelector(".awc-rail").classList.contains("open")`));
    check(
      'missing API key surfaced in the UI',
      await page.waitFor(`/API key/i.test(${page.rail}.querySelector(".awc-rail").innerText)`),
      JSON.stringify(await page.eval(`${page.rail}.querySelector(".awc-rail").innerText`)).slice(0, 120)
    );

    await page.eval(`(() => {
      const p = document.querySelector('article p');
      const r = document.createRange(); r.selectNodeContents(p);
      const s = getSelection(); s.removeAllRanges(); s.addRange(r);
      document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    })()`);
    check(
      'selection action bar appears',
      await page.waitFor('!!document.getElementById("awc-sel-host")?.shadowRoot.querySelector(".awc-selbar.open")')
    );
    check(
      'selection bar offers cross-referencing',
      await page.eval(
        'document.getElementById("awc-sel-host").shadowRoot.querySelector(".awc-selbar").innerText.includes("Cross-reference")'
      )
    );
    page.close();
  }

  /* ---- phase 2: monitors ---- */

  panel = await openHarnessPanel();
  const added = await panel.call({
    type: 'monitors:add',
    url: `http://127.0.0.1:${PORT}/?item=1`,
    title: 'Widget',
    condition: 'Alert me when the price drops below $80 and shipping is under 3 days.'
  });
  check('monitor created via router', /"intervalMinutes":60/.test(added || ''), String(added).slice(0, 120));

  // Point the extension at the mock LLM so the whole pipeline runs offline.
  await panel.call({
    type: 'settings:set',
    patch: { provider: 'openai', apiKey: 'test-key', model: 'mock', baseUrl: `http://127.0.0.1:${LLM_PORT}/v1` }
  });
  panel.close();

  const worker = connect(sw.webSocketDebuggerUrl);
  await worker.ready;
  const run = async (expression) => {
    const r = await worker.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    return r.result?.result?.value;
  };
  const alarms = await run('chrome.alarms.getAll().then(a => JSON.stringify(a))');
  check('monitor alarm scheduled', /awc-monitors/.test(alarms || ''), String(alarms).slice(0, 120));
  const stored = await run('chrome.storage.local.get("monitors").then(d => JSON.stringify(d.monitors))');
  check('monitor persisted to storage', /127\.0\.0\.1/.test(stored || ''), String(stored).slice(0, 120));
  worker.close();

  /* ---- phase 3: full pipeline against the mock LLM ---- */

  page = await openTestPage(`phase=3-${RUN}`);
  check('second page loaded', !!page);
  if (page) {
    const { rail } = page;
    await page.eval(`${rail}.querySelector(".awc-launcher").click()`);
    check('fact-check completes', await page.waitFor(`!!${rail}.querySelector(".awc-claims .awc-card")`));

    const railText = await page.eval(`${rail}.querySelector(".awc-rail").innerText`);
    check('claims rendered', /Shorter wavelengths/i.test(railText || ''), JSON.stringify(railText).slice(0, 140));
    check('verdict + confidence shown', /Supported/.test(railText || '') && /94%/.test(railText || ''));
    check('source citations listed', /Rayleigh, 1871/.test(railText || ''));
    check('source lineage graph drawn', await page.eval(`${rail}.querySelectorAll("svg.awc-lineage path").length > 0`));
    check(
      'inline trust badges injected into the page',
      await page.eval('document.querySelectorAll(".awc-badge").length === 2'),
      `badges=${await page.eval('document.querySelectorAll(".awc-badge").length')}`
    );
    check('inline highlight wraps the source text', await page.eval('document.querySelectorAll("mark.awc-mark").length === 2'));
    check(
      'badge matching tolerates collapsed whitespace',
      await page.eval(
        '[...document.querySelectorAll("mark.awc-mark")].some(m => /shorter\\s+wavelengths/.test(m.textContent))'
      ),
      JSON.stringify(await page.eval('[...document.querySelectorAll("mark.awc-mark")].map(m => m.textContent)'))
    );

    // Semantic Web Tailor
    await page.eval(`[...${rail}.querySelectorAll(".awc-tab")].find(b => b.textContent === "Tailor").click()`);
    await sleep(300);
    await page.eval(`${rail}.querySelector(".awc-modes .awc-btn").click()`);
    check('page rewritten in place', await page.waitFor('!!document.querySelector(".awc-rewrite-body h1")'));
    check('rewrite renders code blocks', await page.eval('!!document.querySelector(".awc-rewrite-body pre code")'));
    check('rewrite escapes injected markup', await page.eval('!document.querySelector(".awc-rewrite-body script")'));

    await page.eval('document.querySelector(".awc-rewrite-restore").click()');
    check(
      'original page restored',
      await page.waitFor('!document.querySelector(".awc-rewrite") && document.querySelectorAll("article p").length >= 8')
    );

    // Cross-site context bridge
    await page.eval(`(() => {
      const p = document.querySelector('article p');
      const r = document.createRange(); r.selectNodeContents(p);
      const s = getSelection(); s.removeAllRanges(); s.addRange(r);
      document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    })()`);
    await page.waitFor('!!document.getElementById("awc-sel-host")?.shadowRoot.querySelector(".awc-selbar.open")');
    await page.eval('document.getElementById("awc-sel-host").shadowRoot.querySelector(".awc-selbar .awc-selbtn").click()');
    check(
      'bridge returns tool-specific queries',
      await page.waitFor('!!document.getElementById("awc-sel-host").shadowRoot.querySelector(".awc-links .awc-link")')
    );
    const bridgeText = await page.eval(
      'document.getElementById("awc-sel-host").shadowRoot.querySelector(".awc-selpanel").innerText'
    );
    check('bridge names the target tool', /GitHub/.test(bridgeText || ''), JSON.stringify(bridgeText).slice(0, 140));
    check('bridge produces a ticket-ready note', /Copy note/.test(bridgeText || ''));

    // Research graph
    await page.eval(`[...${rail}.querySelectorAll(".awc-tab")].find(b => b.textContent === "Tools").click()`);
    await sleep(300);
    await page.eval(`${rail}.querySelector(".awc-btn").click()`);
    await sleep(3000);
    page.close();
  }

  const worker2 = connect(sw.webSocketDebuggerUrl);
  await worker2.ready;
  const docs = await worker2.send('Runtime.evaluate', {
    expression: 'chrome.storage.local.get("graph:docs").then(d => JSON.stringify(d["graph:docs"]))',
    awaitPromise: true,
    returnByValue: true
  });
  const docsJson = docs.result?.result?.value;
  check('research graph stores summarised sources', /sky is blue/i.test(docsJson || ''), String(docsJson).slice(0, 140));
  worker2.close();

  /* ---- phase 4: monitor evaluation + cross-tab synthesis ---- */

  panel = await openHarnessPanel();
  const monitorId = JSON.parse(added).data.id;
  const checked = await panel.call({ type: 'monitors:check', id: monitorId });
  check('monitor extracts structured state', /"price":79.5/.test(checked || ''), String(checked).slice(0, 160));
  check('monitor evaluates the user condition', /"met":true/.test(checked || ''));
  check('monitor records no fetch error', /"error":""/.test(checked || ''), String(checked).slice(0, 160));
  check('monitor check costs a single request', monitorCalls === 1, `llm calls=${monitorCalls}`);

  // Re-checking an unchanged page must not spend any quota at all.
  const before = monitorCalls;
  const recheck = await panel.call({ type: 'monitors:check', id: monitorId });
  check('unchanged page skips the model entirely', monitorCalls === before, `llm calls=${monitorCalls}`);
  check('skipped check is recorded', /"skippedChecks":1/.test(recheck || ''), String(recheck).slice(0, 160));
  check('skipped check keeps the last known state', /"price":79.5/.test(recheck || ''));

  await panel.call({
    type: 'graph:add',
    page: {
      title: 'Haze and Mie scattering',
      url: 'http://127.0.0.1/haze',
      site: '127.0.0.1',
      text: 'Aerosols in the lower atmosphere produce Mie scattering, which dominates on hazy days and washes out the blue of the sky.'
    }
  });
  const synth = await panel.call({ type: 'graph:synthesize' });
  check('synthesis builds a concept graph', /"concepts"/.test(synth || '') && /rayleigh/.test(synth || ''), String(synth).slice(0, 140));
  check('synthesis flags contradictions', /"contradictions":\[\{/.test(synth || ''));
  check('synthesis returns a comparison matrix', /"dimensions":\["Mechanism"/.test(synth || ''));

  // Gemini request contract: exercised against the mock so the wire format is verified.
  await panel.call({
    type: 'settings:set',
    patch: {
      provider: 'gemini',
      apiKey: 'test-key',
      model: 'gemini-3.6-flash',
      baseUrl: `http://127.0.0.1:${LLM_PORT}/v1beta`
    }
  });
  const geminiCall = await panel.call({
    type: 'page:rewrite',
    page: { title: 'G', url: 'http://127.0.0.1/gemini-check', text: 'Some text to rewrite for the gemini path.' },
    mode: 'tldr'
  });
  check('gemini provider returns content', /Gemini OK/.test(geminiCall || ''), String(geminiCall).slice(0, 120));

  const req = geminiRequests.at(-1);
  check('gemini: uses the current default model endpoint', !!req && req.url.includes('gemini-3.6-flash'), req?.url);
  check('gemini: sends the key as a header, not in the URL', !!req?.hasKeyHeader && !req?.keyInUrl);
  check(
    'gemini: omits deprecated sampling parameters',
    !!req && !('temperature' in req.config) && !('topP' in req.config) && !('topK' in req.config),
    JSON.stringify(req?.config)
  );
  check('gemini: request ends on a user turn', req?.lastRole === 'user', String(req?.lastRole));
  check('gemini: sends a system instruction', !!req?.hasSystem);

  await panel.call({
    type: 'settings:set',
    patch: { provider: 'openai', apiKey: 'test-key', model: 'mock', baseUrl: `http://127.0.0.1:${LLM_PORT}/v1` }
  });
  panel.close();

  /* ---- phase 5: side panel dashboard ---- */

  panel = await openHarnessPanel();
  const panelText = await panel.eval('document.body.innerText');
  check('dashboard renders', /Research graph/.test(panelText || ''), JSON.stringify(panelText).slice(0, 120));

  /* the pet is the landing tab: 3D canvas, vitals and the task loop */
  check('pet tab renders vitals', /Health/.test(panelText || '') && /Energy/.test(panelText || ''));
  check(
    'pet mounts a WebGL scene',
    await panel.eval('!!document.querySelector("canvas.pet-canvas")?.getContext("webgl2")')
  );
  check(
    'pet canvas has drawing buffer',
    await panel.eval('document.querySelector("canvas.pet-canvas").width > 0')
  );
  const pet = JSON.parse(await panel.call({ type: 'pet:get' }));
  check('pet:get returns derived vitals', pet?.ok === true && typeof pet.data?.vitals?.health === 'number', JSON.stringify(pet).slice(0, 160));
  check('pet reports observed tab count', (pet?.data?.habits?.tabs ?? 0) >= 0 && typeof pet.data.mood === 'string', String(pet?.data?.mood));
  check('pet derives context from the active tab', typeof pet?.data?.category === 'string' && typeof pet.data.accessory === 'string', `${pet?.data?.category}/${pet?.data?.accessory}`);
  check('pet reports a stress level', ['calm', 'anxious', 'panicking', 'fainted'].includes(pet?.data?.stress), String(pet?.data?.stress));
  check('pet tracks screen time', typeof pet?.data?.sessionMinutes === 'number' && typeof pet.data.needsBreak === 'boolean');

  /* two pets, two sets of stats */
  check('roster lists both pets', pet?.data?.roster?.length === 2, JSON.stringify(pet?.data?.roster));
  check('one pet is active', pet?.data?.roster?.filter((entry) => entry.active).length === 1);
  const swapped = JSON.parse(await panel.call({ type: 'pet:switch', species: 'gugu' }));
  check('switching pets changes species', swapped?.data?.species === 'gugu' && swapped.data.name === 'Gugu', String(swapped?.data?.species));
  const guguJoy = swapped.data.vitals.joy;
  await panel.call({ type: 'pet:switch', species: 'byte' });

  const joyBefore = JSON.parse(await panel.call({ type: 'pet:get' })).data.vitals.joy;
  const newTask = JSON.parse(await panel.call({ type: 'pet:taskAdd', text: 'Ship the pet' }));
  check('task added', newTask?.ok === true && newTask.data[0]?.text === 'Ship the pet');
  const toggled = JSON.parse(await panel.call({ type: 'pet:taskToggle', id: newTask.data[0].id }));
  check('checking off a task feeds the pet', toggled?.ok === true && toggled.data.pet.vitals.joy > joyBefore, `${joyBefore} -> ${toggled?.data?.pet?.vitals?.joy}`);
  check('completed task counted in habits', toggled?.data?.pet?.habits?.tasksDone === 1);
  check('feeding only reached the active pet', toggled?.data?.pet?.species === 'byte');

  const otherAfter = JSON.parse(await panel.call({ type: 'pet:switch', species: 'gugu' }));
  check('the other pet kept its own stats', otherAfter?.data?.vitals?.joy <= guguJoy, `${guguJoy} -> ${otherAfter?.data?.vitals?.joy}`);
  const rested = JSON.parse(await panel.call({ type: 'pet:break' }));
  check('taking a break earns zen and clears the clock', rested?.data?.traits?.zen >= 8 && rested.data.sessionMinutes === 0, JSON.stringify(rested?.data?.traits));
  await panel.call({ type: 'pet:switch', species: 'byte' });

  /* mini-games: playable on demand, and capped so they cannot be farmed */
  const beforePlay = JSON.parse(await panel.call({ type: 'pet:get' })).data.vitals.joy;
  const played = JSON.parse(await panel.call({ type: 'pet:game', score: 6 }));
  check('a finished game rewards the pet', played?.data?.vitals?.joy > beforePlay, `${beforePlay} -> ${played?.data?.vitals?.joy}`);
  check('games are counted for the day', played?.data?.habits?.plays === 1);
  for (let i = 0; i < 8; i++) await panel.call({ type: 'pet:game', score: 9 });
  const farmed = JSON.parse(await panel.call({ type: 'pet:get' }));
  check('game rewards stop at the daily cap', farmed?.data?.habits?.plays === 6, String(farmed?.data?.habits?.plays));

  await panel.eval('document.querySelector(\'[data-tab="pet"]\').click()');
  await sleep(900);
  await panel.eval('[...document.querySelectorAll(".pet-arcade, button")].find(b => b.textContent === "Play \u2026")?.click()');
  await sleep(200);
  check('arcade offers three games', await panel.eval('document.querySelectorAll(".pet-arcade button").length === 3'));
  await panel.eval('document.querySelector(".pet-arcade button").click()');
  await sleep(500);
  check('starting a game shows the HUD', await panel.eval('!document.querySelector(".pet-hud").classList.contains("hidden")'));
  check('the HUD counts down', /Catch/.test(await panel.eval('document.querySelector(".pet-hud").textContent') || ''), JSON.stringify(await panel.eval('document.querySelector(".pet-hud").textContent')));
  await panel.eval('[...document.querySelectorAll(".pet-arcade button")].find(b => b.textContent === "Stop")?.click()');
  await sleep(200);
  check('stopping hides the HUD', await panel.eval('document.querySelector(".pet-hud").classList.contains("hidden")'));

  await panel.eval('document.querySelector(\'[data-tab="monitors"]\').click()');
  await sleep(1200);
  const monitorsText = await panel.eval('document.body.innerText');
  check('monitors dashboard lists the monitor', /Widget/.test(monitorsText || ''), JSON.stringify(monitorsText).slice(0, 140));
  check('monitors dashboard shows extracted state', /\$79\.5/.test(monitorsText || '') && /in stock/.test(monitorsText || ''));
  await panel.eval('document.querySelector(\'[data-tab="graph"]\').click()');
  await sleep(1500);
  const graphText = await panel.eval('document.body.innerText');
  check('graph dashboard renders the matrix', /Mechanism/.test(graphText || ''), JSON.stringify(graphText).slice(0, 140));
  check('graph dashboard draws the concept map', await panel.eval('document.querySelectorAll("svg.graph line").length > 0'));
  await panel.eval('document.querySelector(\'[data-tab="settings"]\').click()');
  await sleep(600);
  check('settings tab renders provider controls', /Provider/.test(await panel.eval('document.body.innerText') || ''));

  /* API inspector: recording is scoped to one origin and a page may only record itself */
  const site = `http://127.0.0.1:${PORT}`;
  const idle = JSON.parse(await panel.call({ type: 'api:status', origin: site }));
  check('api: status starts idle', idle?.ok === true && idle.data.recording === false, JSON.stringify(idle).slice(0, 140));
  const on = JSON.parse(await panel.call({ type: 'api:toggle', origin: site, on: true }));
  check('api: recording can be started for an origin', on?.data?.recording === true, JSON.stringify(on).slice(0, 140));
  const registered = await panel.eval(
    'chrome.scripting.getRegisteredContentScripts({ ids: ["awc-recorder"] }).then(s => JSON.stringify(s))'
  );
  check('api: recorder registered in the MAIN world', /"world":"MAIN"/.test(registered || ''), String(registered).slice(0, 160));
  check(
    'api: recorder is scoped to the recorded origin only',
    /127\.0\.0\.1/.test(registered || '') && !/<all_urls>|\*:\/\//.test(registered || ''),
    String(registered).slice(0, 160)
  );
  const wildcard = JSON.parse(await panel.call({ type: 'api:toggle', origin: 'https://*.example.com', on: true }));
  check('api: a wildcard origin is rejected', wildcard?.ok === false, JSON.stringify(wildcard).slice(0, 120));
  const off = JSON.parse(await panel.call({ type: 'api:toggle', origin: site, on: false }));
  check('api: recording can be stopped', off?.data?.recording === false);
  const cleared = await panel.eval(
    'chrome.scripting.getRegisteredContentScripts({ ids: ["awc-recorder"] }).then(s => JSON.stringify(s))'
  );
  check('api: stopping unregisters the recorder', cleared === '[]', String(cleared).slice(0, 120));

  panel.close();
} catch (err) {
  console.log('FAIL harness ::', err.message);
  ok = false;
} finally {
  // Killing the launcher alone leaves the browser's child processes (and the CDP port) alive.
  proc.kill();
  spawn('taskkill', ['/PID', String(proc.pid), '/T', '/F'], { stdio: 'ignore' });
  await sleep(1000);
  await killStaleBrowsers();
  server.close();
  llm.close();
  await sleep(1000);
  try {
    rmSync(profile, { recursive: true, force: true });
  } catch { /* profile files may still be locked */ }
}

console.log(ok ? '\nALL CHECKS PASSED' : '\nSOME CHECKS FAILED');
process.exit(ok ? 0 : 1);


