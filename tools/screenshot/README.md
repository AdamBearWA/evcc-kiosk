# Kiosk UI screenshot

Regenerates the README's images by rendering the real `kiosk/index.html` in a headless browser
with representative sample data injected — no running device or live EVCC instance needed.

## Usage

From this directory:

```
npm install
npx playwright install chromium    # one-time: downloads the headless browser
npm run shot                       # animated dashboard   -> ../../docs/screenshot.gif
npm run shot:connecting            # the connecting state -> ../../docs/screenshot-connecting.png
```

Both render at 600×1024 (the portrait panel size): the GIF at 1× to keep it small, the connecting
still at 2×. `shot:connecting` stubs the websocket so no frame ever arrives, capturing the
"Connecting to EVCC…" overlay.

The GIF plays three scenes of 3 seconds each: midday solar charging, an evening fast charge from
the grid and home battery, and no car plugged in. To change them, edit `SCENES` in `shot.mjs` —
each is the flat, dotted-key shape the page consumes over its websocket (e.g.
`loadpoints.0.vehicleSoc`).

## How it works

The page is loaded over `file://` with its `WebSocket` and `/api/sessions` `fetch` stubbed, so it
renders fully populated and deterministically. The page's own rendering code runs unchanged.

For the GIF, each scene loads in a fresh page; its CSS animations are then paused and stepped by
hand (`document.getAnimations()`, 100 ms per frame), so every run produces the same frames however
slow the machine. The frames share one 255-colour palette, and each frame after the first marks
the pixels it shares with the previous one transparent, so only the moving dots cost bytes
(about 400 KB for 90 frames).

## Headless Linux note

If Chromium fails to launch with a missing-library error (e.g. `libnspr4.so`), install its system
dependencies:

```
npx playwright install --with-deps chromium   # needs sudo
```

Without sudo, fetch the missing libraries into a local directory and point `LD_LIBRARY_PATH` at
them:

```
apt-get download libnspr4 libnss3
dpkg-deb -x libnspr4_*.deb libs/ && dpkg-deb -x libnss3_*.deb libs/
LD_LIBRARY_PATH="$PWD/libs/usr/lib/x86_64-linux-gnu" npm run shot
```
