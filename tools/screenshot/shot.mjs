// Renders the real kiosk page (kiosk/index.html) for the README:
//   npm run shot              -> docs/screenshot.gif             the dashboard, animated, cycling
//                                                                three scenes (see SCENES)
//   npm run shot:connecting   -> docs/screenshot-connecting.png  the cold-boot "Connecting" notice
// The page is loaded over file:// with its websocket and /api/sessions fetch stubbed, so it renders
// fully populated and deterministically - no running device or live EVCC needed. The page's own
// rendering code runs unchanged.
//
// Usage (from tools/screenshot/):  npm install && npx playwright install chromium
// Optional positional args:        node shot.mjs [--connecting] [path/to/index.html] [out]

import { chromium } from 'playwright';
import gifenc from 'gifenc'; // CommonJS: no named exports
import { PNG } from 'pngjs';
const { GIFEncoder, quantize, applyPalette } = gifenc;
import { fileURLToPath } from 'node:url';
import { writeFileSync } from 'node:fs';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..', '..');
const argv = process.argv.slice(2);
const connecting = argv.includes('--connecting');
const positional = argv.filter((a) => !a.startsWith('--'));
const target = positional[0] || path.join(repoRoot, 'kiosk', 'index.html');
const out = positional[1] || path.join(repoRoot, 'docs', connecting ? 'screenshot-connecting.png' : 'screenshot.gif');

const W = 600, H = 1024;          // the portrait panel
const FRAME_MS = 100;             // GIF frame time; the page's flows step at ~10 fps anyway
const SCENE_FRAMES = 30;          // 3 s per scene

// Scenes, in the flat dotted-key shape the page consumes over its websocket. Powers obey EVCC's
// balance: pv + grid + battery = home + charge (grid +import/-export, battery +discharge/-charge).
const base = {
  siteTitle: 'EVCC', currency: 'USD', tariffGrid: 0.30, tariffFeedIn: 0.08,
  statistics: { '30d': { solarPercentage: 80 } },
  'loadpoints.0.title': 'Charger',
  'loadpoints.0.vehicleTitle': 'Sample Vehicle',
  'loadpoints.0.effectiveLimitSoc': 80,
  'loadpoints.0.vehicleRange': 300,
  'loadpoints.0.minCurrent': 6,
  'loadpoints.0.maxCurrent': 32,
  'loadpoints.0.phasesActive': 1
};
const SCENES = [
  { // Midday: 10000 - 1400 - 1000 = 600 + 7000. Solar charges the car and battery and still exports.
    clock: '13:01',
    data: { ...base, pvPower: 10000, homePower: 600, grid: { power: -1400 }, battery: { power: -1000, soc: 75, capacity: 10.0 },
      'loadpoints.0.connected': true, 'loadpoints.0.charging': true,
      'loadpoints.0.mode': 'smart', 'loadpoints.0.alwaysCharge': 'off',   // EVCC 0.316+: Solar
      'loadpoints.0.chargePower': 7000, 'loadpoints.0.offeredCurrent': 30, 'loadpoints.0.vehicleSoc': 62,
      'loadpoints.0.sessionEnergy': 4200, 'loadpoints.0.sessionSolarPercentage': 92,
      'loadpoints.0.chargeRemainingDuration': 4800, 'loadpoints.0.pvAction': 'enable' }
  },
  { // Evening fast charge: 0 + 5600 + 2500 = 900 + 7200. Grid and the home battery feed the car.
    clock: '19:42',
    data: { ...base, pvPower: 0, homePower: 900, grid: { power: 5600 }, battery: { power: 2500, soc: 41, capacity: 10.0 },
      'loadpoints.0.connected': true, 'loadpoints.0.charging': true, 'loadpoints.0.mode': 'now',
      'loadpoints.0.chargePower': 7200, 'loadpoints.0.offeredCurrent': 32, 'loadpoints.0.vehicleSoc': 48,
      'loadpoints.0.sessionEnergy': 3100, 'loadpoints.0.sessionSolarPercentage': 12,
      'loadpoints.0.chargeRemainingDuration': 9000, 'loadpoints.0.pvAction': '' }
  },
  { // No car: 4200 - 1300 - 2000 = 900. The live session values are the last session's, which
    // EVCC keeps after an unplug.
    clock: '11:20',
    data: { ...base, pvPower: 4200, homePower: 900, grid: { power: -1300 }, battery: { power: -2000, soc: 64, capacity: 10.0 },
      'loadpoints.0.connected': false, 'loadpoints.0.charging': false,
      'loadpoints.0.mode': 'smart', 'loadpoints.0.alwaysCharge': 'off',
      'loadpoints.0.chargePower': 0, 'loadpoints.0.offeredCurrent': 0, 'loadpoints.0.vehicleTitle': '',
      'loadpoints.0.vehicleSoc': 0, 'loadpoints.0.sessionEnergy': 12400, 'loadpoints.0.sessionSolarPercentage': 78,
      'loadpoints.0.pvAction': '' }
  }
];

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: connecting ? 2 : 1 });

// Stubs the page's websocket (one frame, or never for --connecting) and its sessions fetch.
async function openPage(frame) {
  const page = await ctx.newPage();
  await page.addInitScript(({ frame }) => {
    if (!frame) {
      class DeadWS { constructor() { this.readyState = 0; } send() {} close() {} }
      window.WebSocket = DeadWS;
      window.fetch = () => new Promise(() => {});
      return;
    }
    class FakeWS {
      constructor() {
        this.readyState = 1;
        setTimeout(() => { this.onopen && this.onopen(); this.onmessage && this.onmessage({ data: JSON.stringify(frame) }); }, 10);
      }
      send() {} close() {}
    }
    window.WebSocket = FakeWS;
    // One finished session this morning: the "Last session" figures while unplugged.
    window.fetch = (url) => {
      if (('' + url).includes('/api/sessions')) {
        const ended = new Date(); ended.setHours(9, 40, 0, 0);
        const started = new Date(ended.getTime() - 3 * 3600e3);
        return Promise.resolve({ json: () => Promise.resolve([{ created: started.toISOString(), finished: ended.toISOString(),
          chargedEnergy: 12.4, solarPercentage: 78, price: 1.2 }]) });
      }
      return Promise.resolve({ ok: true, json: () => Promise.resolve('') });
    };
  }, { frame });
  await page.goto('file://' + target);
  await page.waitForTimeout(700);
  return page;
}

if (connecting) {
  const page = await openPage(null);
  await page.screenshot({ path: out });
} else {
  // Capture every frame first: the palette is shared, so it's built from all scenes.
  const frames = [];
  for (const scene of SCENES) {
    const page = await openPage(scene.data);
    await page.evaluate((clock) => {
      document.getElementById('clock').textContent = clock;
      document.getAnimations().forEach((a) => a.pause()); // drive the flows by hand from here
    }, scene.clock);
    for (let f = 0; f < SCENE_FRAMES; f++) {
      await page.evaluate((t) => document.getAnimations().forEach((a) => { a.currentTime = t; }), f * FRAME_MS);
      frames.push(PNG.sync.read(await page.screenshot()).data);
    }
    await page.close();
  }

  // 255 colours from the first frame of each scene, plus one reserved for "unchanged". Each frame
  // after the first marks the pixels it shares with the previous frame transparent, so only the
  // moving dots (and scene changes) cost bytes.
  const sample = Buffer.concat(SCENES.map((_, i) => frames[i * SCENE_FRAMES]));
  const palette = quantize(sample, 255);
  while (palette.length < 255) palette.push([0, 0, 0]);
  const CLEAR = palette.length;
  palette.push([0, 0, 0]);

  const gif = GIFEncoder();
  frames.forEach((rgba, i) => {
    const index = applyPalette(rgba, palette);
    if (i > 0) {
      const prev = frames[i - 1];
      for (let p = 0, o = 0; p < index.length; p++, o += 4) {
        if (rgba[o] === prev[o] && rgba[o + 1] === prev[o + 1] && rgba[o + 2] === prev[o + 2]) index[p] = CLEAR;
      }
    }
    const last = (i + 1) % SCENE_FRAMES === 0;
    gif.writeFrame(index, W, H, {
      palette: i === 0 ? palette : undefined,
      delay: last ? FRAME_MS * 5 : FRAME_MS, // a short pause before each scene change
      transparent: i > 0, transparentIndex: CLEAR, dispose: 1
    });
  });
  gif.finish();
  writeFileSync(out, gif.bytes());
}

await browser.close();
console.log('wrote ' + out);
