import { build, context } from 'esbuild';
import { cp, mkdir, rm } from 'node:fs/promises';

const outdir = 'dist';
const watch = process.argv.includes('--watch');

const common = {
  bundle: true,
  target: 'chrome114',
  logLevel: 'info',
  sourcemap: watch ? 'inline' : false
};

// Service worker and side panel load as modules; content scripts must be classic scripts.
const builds = [
  { ...common, entryPoints: { background: 'src/background/index.ts' }, outdir, format: 'esm' },
  { ...common, entryPoints: { sidepanel: 'src/sidepanel/sidepanel.ts' }, outdir, format: 'esm' },
  { ...common, entryPoints: { content: 'src/content/index.ts' }, outdir, format: 'iife' },
  // Injected into the page's own world on demand, so it must not touch any chrome.* API.
  { ...common, entryPoints: { recorder: 'src/content/recorder.ts' }, outdir, format: 'iife' }
];

async function copyStatic() {
  await cp('manifest.json', `${outdir}/manifest.json`);
  await cp('src/content/content.css', `${outdir}/content.css`);
  await cp('src/sidepanel/sidepanel.html', `${outdir}/sidepanel.html`);
  await cp('src/sidepanel/sidepanel.css', `${outdir}/sidepanel.css`);
  await cp('icons', `${outdir}/icons`, { recursive: true });
}

await rm(outdir, { recursive: true, force: true });
await mkdir(outdir, { recursive: true });

if (watch) {
  for (const options of builds) {
    const ctx = await context(options);
    await ctx.watch();
  }
  await copyStatic();
  console.log('watching...');
} else {
  await Promise.all(builds.map((options) => build(options)));
  await copyStatic();
  console.log('built ->', outdir);
}
