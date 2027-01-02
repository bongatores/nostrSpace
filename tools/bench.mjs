// Graphics benchmark + screenshot harness.
//   node tools/bench.mjs [label] [url]
// Needs the dev server (pnpm dev) and a Chromium (set CHROME=/path/to/chrome, or Playwright's own).
// For every demo shot it drives DemoDirector.step(1/60) each frame and records, per shot:
//   frame ms (avg / p95 / max), draw calls, triangles, geometries, textures (renderer.info),
//   plus a PNG. Results go to bench/<label>/results.json and bench/<label>/<shot>.png.
//
// NOTE: headless Chromium usually renders through ANGLE/SwiftShader, so absolute frame times are
// pessimistic. Compare runs made on the SAME machine; draw calls / triangles are hardware independent.
import { chromium } from 'playwright';
import { mkdirSync, writeFileSync } from 'node:fs';

const label = process.argv[2] || 'run';
const url = process.argv[3] || 'http://localhost:5173/?demo=1';
const out = `bench/${label}`;
mkdirSync(out, { recursive: true });

export const SHOTS = [
  'galaxy',
  'starship',
  'combat',
  'reentry',
  'planet',
  'turret',
  'apoc_volcanic',
  'apoc_glacier_night',
  'apoc_station_siege',
];
const WARMUP_FRAMES = 40;
const MEASURE_FRAMES = 120;

const browser = await chromium.launch({
  executablePath: process.env.CHROME || undefined,
  args: ['--use-angle=gl', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e.message).slice(0, 300)));
page.on('console', (m) => m.type() === 'error' && errors.push(m.text().slice(0, 300)));

await page.goto(url);
await page.waitForFunction(() => window.__NOSTRSPACE_DEMO__?.ready, null, { timeout: 120000 });

const results = {};
for (const shot of SHOTS) {
  await page.evaluate((name) => window.__NOSTRSPACE_DEMO__.setupShot(name), shot);
  const stats = await page.evaluate(
    ({ warm, frames }) =>
      new Promise((resolve) => {
        const demo = window.__NOSTRSPACE_DEMO__;
        const info = demo.renderer.info;
        info.autoReset = false; // composer + warp render several passes per frame
        const times = [];
        const calls = [];
        const tris = [];
        let n = 0;
        let last = performance.now();
        const loop = (now) => {
          demo.step(1 / 60);
          // the scene's own tick (registered earlier) has already rendered this frame
          if (n >= warm) {
            times.push(now - last);
            calls.push(info.render.calls);
            tris.push(info.render.triangles);
          }
          last = now;
          info.reset();
          n += 1;
          if (n < warm + frames) requestAnimationFrame(loop);
          else {
            const sorted = [...times].sort((a, b) => a - b);
            const avg = (a) => a.reduce((s, v) => s + v, 0) / Math.max(1, a.length);
            resolve({
              frameMsAvg: +avg(times).toFixed(2),
              frameMsP95: +sorted[Math.floor(sorted.length * 0.95)].toFixed(2),
              frameMsMax: +sorted[sorted.length - 1].toFixed(2),
              drawCalls: Math.round(avg(calls)),
              triangles: Math.round(avg(tris)),
              geometries: info.memory.geometries,
              textures: info.memory.textures,
              programs: info.programs?.length ?? 0,
            });
          }
        };
        requestAnimationFrame(loop);
      }),
    { warm: WARMUP_FRAMES, frames: MEASURE_FRAMES }
  );
  await page.screenshot({ path: `${out}/${shot}.png` });
  results[shot] = stats;
  console.log(shot.padEnd(20), JSON.stringify(stats));
}

writeFileSync(`${out}/results.json`, JSON.stringify({ label, url, errors, results }, null, 2));
if (errors.length) console.log('page errors:', [...new Set(errors)].slice(0, 8));
await browser.close();
