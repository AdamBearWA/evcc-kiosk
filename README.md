# evcc-kiosk
Configuration for a Raspberry Pi Zero 2 W with a Waveshare ZERO-DISP-7a display running EVCC server and a custom lightweight UI in kiosk mode

<p>
  <img src="docs/screenshot.gif" alt="The custom EVCC kiosk UI in portrait, animated through three scenes. An illustrated house with roof solar panels, a grid pylon, a wall battery and the car in a carport shows dots flowing along each wire in the direction power moves. Midday: solar charges the car and battery and exports the rest. Evening: the grid and the home battery fast-charge the car. No car: the carport is empty, the vehicle card shows the mode the next charge will use and the last session, and the charge-current slider is hidden" width="300">
  <img src="docs/screenshot-connecting.png" alt="The connecting notice shown on a cold boot until the EVCC server responds" width="300">
</p>

_Left: the dashboard, cycling through a sunny midday charge, an evening fast charge from the grid and home battery, and no car plugged in. Dots on each wire show which way power is flowing, moving faster for more power. For ten minutes after an unplug, the vehicle card shows a **Session complete** summary (energy added, solar share and cost). Right: the **Connecting to EVCC…** notice shown on a cold boot, or whenever the server is unavailable, until live data arrives (so it never displays misleading zeros)._

## Pre-requisites

### Hardware

* [Rasbperry Pi Zero 2 W](https://www.raspberrypi.com/products/raspberry-pi-zero-2-w/)
* [Waveshare 7" Display Zero-DISP-7A](https://www.waveshare.com/wiki/Zero-DISP-7A)
* Micro SD Card
* USB-C power supply
  * 5V 3A+ so it powers both the display and Pi reliably
* Ethernet cable (this guide does not include WiFi configuration)

### Software

Download and install [Raspberry Pi Imager](https://www.raspberrypi.com/software/).
When you run it follow the options below to load the EVCC specific version to your SD card.

1. Device: Raspberry Pi Zero 2 W `Next`
2. OS: Other specific-purpose OS > Home automation > evcc > evcc `Next`
3. Storage: Choose your SD card `Next`

## Configuration

1. Insert the SD card with the EVCC software into the Pi
2. Install the Pi on the back of the display
3. Plug in ethernet and USB-C power
4. Wait for the device to boot
5. SSH into the device
   1. Run this command on your local machine (bash & PowerShell): `ssh admin@evcc`
   2. When prompted for the password enter `admin`
   3. When prompted, change the password
6. Reconnect to the device via SSH with the new password
7. Apply the tweaks script to the device by running this command:
   - `sudo apt install -y curl && curl -sSL https://raw.githubusercontent.com/AdamBearWA/evcc-kiosk/main/tweaks.sh | sudo bash`
8. Wait for the device to reboot
9. Reconnect to the device via SSH with the new password
10. Configure the device by running this command":
    - `curl -sSL https://raw.githubusercontent.com/AdamBearWA/evcc-kiosk/main/configure.sh | sudo bash`

`configure.sh` installs a custom kiosk UI (`kiosk/index.html`) to `/var/lib/kiosk/` and points the browser at it. The page is dark-themed out of the box, so no one-off theme setup is needed. During this step you are prompted to set your **timezone** and the **EVCC admin password**.

### Timezone

The kiosk clock shows the device's **local time**, so the device needs the correct timezone set. `configure.sh` prompts for it during setup. To set or change it afterwards, use an [IANA timezone name](https://en.wikipedia.org/wiki/List_of_tz_database_time_zones) — the kiosk clock picks up the change automatically:

```
sudo timedatectl set-timezone Australia/Perth   # list all options with: timedatectl list-timezones
```

## Remote access

The device exposes three HTTP interfaces on the local network:

| Port | Interface |
|------|-----------|
| `7070` | EVCC full UI and API |
| `8080` | Lightweight kiosk UI (same page shown on the display) |
| `9090` | EVCC admin UI |

Open `http://evcc:8080` from any browser on your network to view the kiosk UI remotely. Port `8080` is served by nginx, which also proxies EVCC's API and websocket, so the page works the same from any browser with no configuration.

## Maintenance

The device maintains itself nightly at 04:00 via the `kiosk-update.timer` systemd timer, which runs a single ordered job:

1. Refreshes the apt package lists.
2. Applies unattended upgrades, scoped to **Debian security updates** and **evcc** only. `needrestart` restarts any services affected by a library update so the patches take effect without a reboot.
3. Recycles the browser exactly once: it **reboots** if a kernel update requires it (which also clears the gradual WPEWebKit memory growth), otherwise it just **restarts the browser** (which clears that growth on its own).

The kernel, Armbian board-support packages, and general OS packages are deliberately **excluded** from the automatic upgrades to keep the pinned, hand-built Cog browser stable. Apply those manually when needed:

```
sudo apt update && sudo apt full-upgrade
sudo reboot
```

## Performance

The Pi Zero 2 W is a modest device (quad-core Cortex-A53 at 1 GHz, 512 MB RAM), and EVCC's stock single-page app — Vue with an animated SVG energy-flow diagram and charts — is **CPU-bound** on this weak core: rendered locally, each touch takes 2–3 s to repaint, while the same instance is instant from a remote browser running on faster hardware. The CPU is the ultimate limit on how fast that app can repaint here.

The local display therefore runs a **custom lightweight UI** instead (see below); it is the single biggest factor in the kiosk's responsiveness. Alongside it, `tweaks.sh` and `configure.sh` apply a few targeted measures:

* **OOM safety ceiling** — `MemoryMax` on `kiosk.service` caps the browser cgroup, so a slow WPEWebKit memory leak is restarted rather than triggering a system-wide OOM that could take down `evcc`.
* **Unused services disabled** — `avahi`, `bluetooth` and `rpcbind` are turned off to trim the footprint and attack surface.
* **SD-card wear reduction** — volatile journald storage and a tmpfs `/tmp`.

### The custom kiosk UI

The local display loads a purpose-built page, `kiosk/index.html`, installed to `/var/www/kiosk/index.html` and served by nginx on `http://localhost:8080/`:

* **Plain DOM, inline CSS, vanilla JS** — no framework, no charts. Each update rewrites a few text nodes and attributes, so a touch is a trivial repaint rather than a full re-render.
* **One small, throttled animation** — the house scene is a single inline SVG whose power flows are dots moving along each wire (a dashed stroke with an animated offset). To stay light on the Pi Zero, the dots step at about 10 frames a second instead of 60, wires with no power don't animate, and the animation pauses while a finger is on the screen.
* **Talks to EVCC through nginx** — it streams live updates over the `/ws` websocket, reads `/api/sessions`, and posts charge-mode changes to `/api/loadpoints/{id}/...`. nginx (`nginx-light`, one worker) proxies `/api/` and `/ws` to EVCC on `:7070` and drops the `Origin` header: since 0.320, EVCC rejects websockets from any other origin and sends no CORS headers, so the page can no longer talk to `:7070` directly.
* **No external/CDN assets** — fully self-contained for an offline kiosk.
* **Connection-aware** — shows a *Connecting to EVCC…* notice on startup or while the server is unavailable, then reveals the dashboard once live data arrives, so it never displays a screen of misleading zeros.

The screenshots above are produced by [`tools/screenshot/`](tools/screenshot/), which renders the page in a headless browser with sample data; run `npm run shot` (the animated dashboard) and `npm run shot:connecting` there to regenerate them after UI changes.

The browser's resident set sits at around **62 MiB**, well within the `MemoryMax` ceiling, and zram swap use stays low — light enough that the CPU governor can stay on the stock `ondemand` setting while touch remains responsive.
