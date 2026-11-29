// Renders the real kiosk page (kiosk/index.html) to docs/screenshot.png for the README.
// The page is loaded over file:// with its websocket and /api/sessions fetch stubbed, so it
// renders fully populated and deterministically - no running device or live EVCC needed.
//
// Usage (from tools/screenshot/):  npm install && npx playwright install chromium
//   Live dashboard (default):      npm run shot              -> docs/screenshot.png
//   Connecting overlay:            npm run shot:connecting   -> docs/screenshot-connecting.png
//   No car plugged in:             npm run shot:unplugged    -> docs/screenshot-unplugged.png
// Optional positional args:        node shot.mjs [--connecting|--unplugged] [path/to/index.html] [out.png]

import { chromium } from 'playwright';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..', '..');
const argv = process.argv.slice(2);
const connecting = argv.includes('--connecting'); // render the "Connecting to EVCC…" overlay instead
const unplugged = argv.includes('--unplugged');   // render the no-car-plugged-in dashboard
const positional = argv.filter((a) => !a.startsWith('--'));
const target = positional[0] || path.join(repoRoot, 'kiosk', 'index.html');
const out = positional[1] || path.join(repoRoot, 'docs',
  connecting ? 'screenshot-connecting.png' : unplugged ? 'screenshot-unplugged.png' : 'screenshot.png');

// Representative "charging on solar" scene, in the flat dotted-key shape the page consumes over
// its websocket. Edit these values to change what the screenshot shows.
// Powers obey EVCC's balance: pv + grid + battery = home + charge
// (grid +import/-export, battery +discharge/-charge). Here a big solar day powers
// the car and battery and still exports: 10000 - 1400 - 1000 = 600 + 7000 = 7600 W.
const sample = {
  siteTitle: 'EVCC', currency: 'USD', tariffGrid: 0.30, tariffFeedIn: 0.08,
  statistics: { '30d': { solarPercentage: 80 } },
  pvPower: 10000, homePower: 600,
  grid: { power: -1400 },                             // negative = exporting
  battery: { power: -1000, soc: 75, capacity: 10.0 }, // negative = charging
  'loadpoints.0.title': 'Charger',
  'loadpoints.0.vehicleTitle': 'Sample Vehicle',
  'loadpoints.0.connected': true,
  'loadpoints.0.charging': true,
  'loadpoints.0.mode': 'smart',                     // EVCC 0.316+: Solar = smart + alwaysCharge off
  'loadpoints.0.alwaysCharge': 'off',
  'loadpoints.0.chargePower': 7000,
  'loadpoints.0.vehicleSoc': 62,
  'loadpoints.0.effectiveLimitSoc': 80,
  'loadpoints.0.vehicleRange': 300,
  'loadpoints.0.sessionEnergy': 4200,                // Wh
  'loadpoints.0.sessionSolarPercentage': 92,
  'loadpoints.0.chargeRemainingDuration': 4800,      // seconds to the limit
  'loadpoints.0.pvAction': 'enable',
  // Charge-current limits + live offered current drive the manual slider. In a non-manual mode
  // (here Solar) the slider mirrors the value EVCC offers: 30 A single-phase ~= 7.0 kW.
  'loadpoints.0.minCurrent': 6,
  'loadpoints.0.maxCurrent': 32,
  'loadpoints.0.offeredCurrent': 30,
  'loadpoints.0.phasesActive': 1
};

// "No car plugged in" scene: a sunny afternoon filling the home battery and exporting the rest.
// 4200 - 1300 - 2000 = 900 W of home load. The live session values are those of the last session,
// which EVCC keeps after an unplug.
const unpluggedSample = {
  ...sample,
  pvPower: 4200, homePower: 900,
  grid: { power: -1300 },
  battery: { power: -2000, soc: 64, capacity: 10.0 },
  'loadpoints.0.connected': false,
  'loadpoints.0.charging': false,
  'loadpoints.0.chargePower': 0,
  'loadpoints.0.vehicleTitle': '',
  'loadpoints.0.vehicleSoc': 0,
  'loadpoints.0.offeredCurrent': 0,
  'loadpoints.0.sessionEnergy': 12400,
  'loadpoints.0.sessionSolarPercentage': 78,
  'loadpoints.0.pvAction': ''
};
const frame = unplugged ? unpluggedSample : sample;

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 600, height: 1024 }, deviceScaleFactor: 2 });
const page = await ctx.newPage();

await page.addInitScript(({ sample, connecting }) => {
  if (connecting) {
    // Never delivers a frame, so the page keeps its "Connecting to EVCC…" overlay up.
    class DeadWS { constructor() { this.readyState = 0; } send() {} close() {} }
    window.WebSocket = DeadWS;
    window.fetch = () => new Promise(() => {});
    return;
  }
  // Fake websocket: connects, then pushes one snapshot frame.
  class FakeWS {
    constructor() {
      this.readyState = 1;
      setTimeout(() => {
        this.onopen && this.onopen();
        this.onmessage && this.onmessage({ data: JSON.stringify(sample) });
      }, 10);
    }
    send() {} close() {}
  }
  window.WebSocket = FakeWS;
  // Stub fetch: /api/sessions returns one finished session today; anything else is a no-op.
  window.fetch = (url) => {
    if (('' + url).includes('/api/sessions')) {
      const ended = new Date(); ended.setHours(9, 40, 0, 0);
      const started = new Date(ended.getTime() - 3 * 3600e3);
      return Promise.resolve({ json: () => Promise.resolve([{ created: started.toISOString(), finished: ended.toISOString(),
        chargedEnergy: 12.4, solarPercentage: 78, price: 1.2 }]) });
    }
    return Promise.resolve({ ok: true, json: () => Promise.resolve('pv') });
  };
}, { sample: frame, connecting });

await page.goto('file://' + target);
await page.waitForTimeout(700);
await page.screenshot({ path: out });
await browser.close();
console.log('wrote ' + out);
