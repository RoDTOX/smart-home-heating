<div align="center">

# 🔥 Smart Home Heating

<p align="center">
  <img src="https://readme-typing-svg.demolab.com?font=Fira+Code&weight=600&size=16&pause=1000&color=F59E0B&center=true&vCenter=true&width=640&lines=Autonomous+Multi-Zone+Underfloor+Heating;TPI+Screed+Pulse+Control+%E2%80%A2+Zero+Overshoot;Weather-Shifted+Predictive+Preheating;Plug-and-Play+BTHome+v2+BLE+Sensors;433.92+MHz+Wireless+Boiler+Actuation" alt="Typing SVG" />
</p>

<p align="center">
  <b>Autonomous climate control for hydronic underfloor heating — install once, calibrate once, forget it.</b><br/>
  <i>Precision screed pulse modulation engineered for high thermal mass. 100% local execution with zero cloud dependencies.</i>
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-blue.svg?style=flat-square" alt="License" /></a>
  <img src="https://img.shields.io/badge/Operation-100%25%20Local%20(Cloud--Free)-success.svg?style=flat-square" alt="Local" />
  <img src="https://img.shields.io/badge/Hardware-ESP32%204--Relay%20Board-orange.svg?style=flat-square&logo=espressif" alt="Hardware" />
  <img src="https://img.shields.io/badge/Precision-%C2%B10.3%20%C2%B0C%20Target-brightgreen.svg?style=flat-square" alt="Precision" />
  <img src="https://img.shields.io/badge/Sensors-BTHome%20v2%20BLE-blue.svg?style=flat-square&logo=bluetooth" alt="Sensors" />
  <img src="https://img.shields.io/badge/Interface-Embedded%20React%20PWA-purple.svg?style=flat-square" alt="Web UI" />
</p>

<p align="center">
  <a href="#-key-benefits"><b>Benefits</b></a> •
  <a href="#-live-dashboard"><b>Live UI</b></a> •
  <a href="#-supported-ble-sensors"><b>BLE Sensors</b></a> •
  <a href="#-quick-start"><b>Quick Start</b></a> •
  <a href="#-hardware--api"><b>Hardware &amp; API</b></a> •
  <a href="#-safety--failsafes"><b>Safety</b></a> •
  <a href="#-documentation"><b>Docs</b></a>
</p>

<br/>

<p align="center">
  <img src="docs/smart_heating_banner.png" alt="Smart Home Heating Hardware Controller and Tablet Dashboard" width="100%" />
</p>

</div>

---

## 🌟 Key Benefits

<table>
  <tr>
    <td width="50%" valign="top">
      <b>🛡️ 100% Local &amp; Cloud-Free</b><br/>
      Runs completely inside your LAN on a single ESP32. No cloud accounts, no subscriptions, and zero external dependencies — if internet drops, heating continues uninterrupted.
    </td>
    <td width="50%" valign="top">
      <b>🌡️ ±0.3 °C Screed Comfort (TPI)</b><br/>
      Underfloor screeds carry hours of thermal inertia that cause classic on/off thermostats to overshoot. Hourly Time-Proportional &amp; Integral (TPI) pulse modulation eliminates hot/cold swings.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <b>🌤️ Weather-Compensated Preheating</b><br/>
      Reads local outdoor temperature via Open-Meteo (optional) to adjust duty cycle proactively and start morning warm-up earlier on freezing days so rooms hit target right on schedule.
    </td>
    <td width="50%" valign="top">
      <b>📡 Zero-Wire BTHome v2 Sensors</b><br/>
      Passively listens to off-the-shelf BLE room thermometers (Shelly BLU H&amp;T or Xiaomi PVVX). No wall wiring, no pairing, and 1–2 year coin-cell battery life.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <b>🔥 Wireless Boiler Control</b><br/>
      Drives the gas boiler over 433.92 MHz OOK radio frames (or dry-contact relay) with no cable needed between the underfloor manifold and the boiler.
    </td>
    <td width="50%" valign="top">
      <b>🔒 Embedded Hydraulic Failsafes</b><br/>
      Actuator opening interlock before ignition, burner anti-short-cycling guard, pump overrun cooldown, open-window detection, sensor-loss fallback, and automatic frost protection.
    </td>
  </tr>
</table>

---

## 📱 Live Dashboard

Served directly from the ESP32 Flash filesystem (LittleFS) as a single compressed React PWA (`index.html.gz`), loading in milliseconds on phones, tablets, and desktops.

<p align="center">
  <img src="docs/ui_dashboard.jpg" alt="Smart Home Heating Live Dashboard" width="100%" />
</p>

- **Zone Control &amp; Schedules:** Live room cards with one-tap temporary boost trims (auto-expiring at the next schedule slot), weekday/weekend schedules, and one-touch Away mode.
- **24h Telemetry &amp; Gas Metering:** Synchronized hourly temperature/valve charts, daily and billing-cycle gas consumption (`m³` and cost), plus burner runtime tracking.
- **Diagnostics &amp; TPI Lab:** Persistent DTC event log with timestamps, live TPI duty breakdown, and a built-in CLI/API traffic inspector.
- **Built-in AI Diagnostics Assistant (Optional):** Optional Gemini chat drawer for natural-language status queries, DTC troubleshooting, and setpoint control — API key stored locally in ESP32 NVS (never exported in config backups, removable anytime).
- **Local Admin Security:** Password-protected Admin panel (`X-SH-Pass`, reverse-proxy safe) with physical `BOOT` button (10s hold) password reset.

---

## 📡 Supported BLE Sensors

The ESP32 passively decodes standard **BTHome v2** (unencrypted) and **PVVX Custom** BLE advertisements via NimBLE — no active Bluetooth connections or pairing required.

| Sensor | Setup | Notes |
|---|---|---|
| **Shelly BLU H&amp;T** / **Display ZB** | **Plug &amp; Play** | Broadcasts standard unencrypted BTHome v2 out of the box (ensure encryption is off in Shelly app). |
| **Xiaomi Mijia LYWSD03MMC** | Flash PVVX (~30s) | Flash open-source **PVVX** firmware (BTHome v2 advertising) wirelessly from Chrome/Edge via **[TelinkMiFlasher](https://pvvx.github.io/ATC_MiThermometer/TelinkMiFlasher.html)**. |
| **Xiaomi Monitor 3 Mini (`MJWSD06MMC`)** | Flash PVVX (~30s) | Modern Telink + Sensirion SHTV4 successor to LYWSD03MMC; supported by **[TelinkMiFlasher](https://pvvx.github.io/ATC_MiThermometer/TelinkMiFlasher.html)**. |

> See [Hardware &amp; Sensor Guide](docs/hardware_esp32_relay.md#6-ble-room-sensors--telinkmiflasher-guide) for step-by-step flashing instructions and sensor assignment.

---

## 💡 System Architecture

```text
 ┌────────────────────────┐          ┌───────────────────────────┐          ┌───────────────────────────┐
 │  BTHome v2 BLE Sensors │──(BLE)──►│    ESP32-Relay X4 Unit    │──Relays─►│  230V Thermal Actuators   │
 │  (Shelly / Xiaomi)     │ Passive  │                           │          │  (Underfloor Manifold)    │
 └────────────────────────┘          │  • TPI Screed Pulse Loop  │          └───────────────────────────┘
 ┌────────────────────────┐          │  • Weather Compensation   │                       │
 │  Open-Meteo Weather    │──(HTTP)─►│  • Hydraulic Failsafes    │──(433 MHz)───────────►│  Gas Boiler (ON/OFF)      │
 │  (Optional Outdoor T)  │          │  • Embedded React Web UI  │   Radio Trigger       └───────────────────────────┘
 └────────────────────────┘          └───────────────────────────┘
```

---

## 🚀 Quick Start

### 1. Configure Credentials (`include/secrets.h`)

Create an untracked `include/secrets.h` file:

```c
#pragma once
#define DEFAULT_WIFI_SSID "Your_WiFi_SSID"
#define DEFAULT_WIFI_PASS "Your_WiFi_Password"
#define OTA_USER          "admin"
#define OTA_PASS          "smarthome"
```

### 2. First-Time USB Flash

Flash the bootloader, expanded OTA partition table (`partitions_sh.csv`), firmware, and web UI in one command:

```bash
python tools/sh_build_flash.py --usb
```

### 3. Wireless OTA Updates

Once installed, update firmware and/or the React dashboard over Wi-Fi without touching the controller:

```bash
# Build and flash firmware + web UI over Wi-Fi
python tools/sh_build_flash.py

# Fast web UI-only rebuild and upload (~15s, no reboot)
python tools/sh_build_flash.py --ui-only
```

---

## 🛠️ Hardware &amp; API

<details id="hardware--api">
<summary><b>Hardware Pinout (ESP32-Relay X4 V1.1)</b></summary>

<br/>

| Component | ESP32 Pin | Role |
|---|---|---|
| **Relay 1–3** | `GPIO32`, `GPIO33`, `GPIO25` | 230V NC thermal actuators (configurable per zone) |
| **Relay 4** | `GPIO26` | Optional circulation pump (GPA) or 4th zone |
| **433.92 MHz TX** | `GPIO19` | OOK wireless boiler ON/OFF transmitter |
| **Status LED** | `GPIO23` (Active LOW) | Heartbeat and radio/command activity |
| **BOOT Button** | `GPIO0` (Active LOW) | Hold 10s at runtime to reset Admin password to default |

</details>

<details>
<summary><b>CLI &amp; Key REST API Endpoints</b></summary>

<br/>

```bash
python tools/sh_esp_cli.py status                  # Live boiler & zone telemetry
python tools/sh_esp_cli.py zone 1 target 22.5      # Temporary target boost
python tools/sh_esp_cli.py away on                 # Enable global Away mode
python tools/sh_esp_cli.py diag                    # Active DTCs & diagnostics
```

| Method | Endpoint | Purpose |
|---|---|---|
| `GET` | `/api/boiler/status` | Firmware version, boiler state, outdoor temp, heap, gas meter telemetry |
| `GET` | `/api/zones` | Zone temperatures, setpoints, valve states, TPI duty, schedule summary |
| `GET` | `/api/ble/sensors` | Live decoded BTHome v2 / PVVX BLE sensors (temp, humidity, battery, RSSI) |
| `GET` | `/api/history?range=24h\|5d` | Persistent LittleFS temperature, weather, and valve history |
| `GET` | `/api/diag/status` | Active DTCs and subsystem self-checks |
| `GET` / `POST` | `/api/config/export`, `/api/config/import` | Portable JSON configuration backup/restore (credentials excluded) |

*Full endpoint documentation: [REST API Reference](docs/api_reference.md). Telnet console also available on port `23`.*

</details>

---

## 🔒 Safety &amp; Failsafes

- **Actuator Opening Interlock:** Waits for thermal actuators to physically open before firing the boiler, preventing pump dead-heading against closed loops.
- **Overrun Heat Dissipation:** Holds the last active valve open during firing and for a cooldown period after burner shutdown.
- **Burner Anti-Short-Cycling:** Enforces minimum burner run and pause durations across all ON/OFF sources.
- **Automatic Frost Protection:** Engages heating immediately if any zone drops below the frost threshold, regardless of schedule or Away mode.
- **Sensor Loss Fallback:** Keeps heating at a safe fallback duty cycle and raises `DTC-101` if a room sensor stops reporting.
- **Safe Boot:** Boots with all valves closed, transmits an immediate boiler OFF frame, and completes sensor warm-up before issuing any heat demand.

---

## 📄 Documentation

- **[System Architecture](docs/architecture.md)** — Software modules, memory layout, and TPI control loop math.
- **[Hardware &amp; Sensor Guide](docs/hardware_esp32_relay.md)** — ESP32-Relay X4 pinout, USB/OTA flashing, and BLE sensor setup (Shelly BLU &amp; Xiaomi TelinkMiFlasher).
- **[Hydraulics &amp; Failsafes](docs/underfloor_heating_hydraulics_and_failsafes.md)** — Underfloor manifold hydraulics, bypass loops, and installation guide.
- **[REST API Reference](docs/api_reference.md)** — Complete JSON endpoint specification.
- **[EU Compliance Notes](docs/compliance.md)** — Software requirements for CE / RED / CRA readiness.

---

## 📜 License

Released under the [MIT License](LICENSE) — © [Bogdan Seceleanu](https://github.com/RoDTOX).
