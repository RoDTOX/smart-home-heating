# Hardware & BLE Sensor Guide (ESP32-Relay X4 V1.1)

This guide documents the controller hardware specifications, GPIO pinout, first-time USB flashing, wireless OTA updates, and BLE room sensor setup (including flashing Xiaomi sensors with **pvvx TelinkMiFlasher**).

---

## 1. Controller Board Specifications

- **Board:** ESP32-Relay X4 V1.1 (AC 90–250 V or DC 7–30 V / 5 V power input)
- **Module:** ESP32-WROOM-32E (4 MB SPI Flash)
- **SoC:** ESP32-D0WD-V3 (Revision 3), Xtensa Dual-Core 32-bit @ 240 MHz
- **RAM:** 320 KB internal SRAM
- **Connectivity:** Wi-Fi 802.11 b/g/n (2.4 GHz) + Bluetooth 4.2 / BLE (NimBLE passive scanning)

---

## 2. GPIO Pinout

| Hardware Function | ESP32 Pin | Active Level | Notes |
|---|---|---|---|
| **Relay 1 (Zone 1)** | `GPIO32` | `HIGH` (Active) | Drives 230 V NC thermal actuators (configurable) |
| **Relay 2 (Zone 2)** | `GPIO33` | `HIGH` (Active) | Drives 230 V NC thermal actuators (configurable) |
| **Relay 3 (Zone 3)** | `GPIO25` | `HIGH` (Active) | Drives 230 V NC thermal actuators (configurable) |
| **Relay 4 (Aux / GPA Pump)** | `GPIO26` | `HIGH` (Active) | Dry contact — optional circulation pump or 4th zone |
| **Status LED (On-board)** | `GPIO23` | `LOW` (Lit) | Fast blinks on radio/API activity; off when idle on Wi-Fi |
| **433.92 MHz TX (DATA)** | `GPIO19` | `HIGH` / `LOW` | OOK wireless boiler ON/OFF frame transmitter |
| **UART TX** | `GPIO1` | — | Connected to programming header |
| **UART RX** | `GPIO3` | — | Connected to programming header |
| **BOOT Button** | `GPIO0` | `LOW` (Pressed) | Bootloader entry on reset; hold 10 s at runtime to reset Admin password |
| **Reset Button** | `EN` / `RST` | `LOW` (Pressed) | Hardware reset |

---

## 3. First-Time USB Flashing (USB-UART Bridge)

Use a 3.3 V USB-to-TTL adapter (CP2102 / FT232 / CH340). If you don't have a dedicated adapter, any **NodeMCU ESP8266** board works as a transparent USB-UART bridge.

### A. Wiring

- **Standard USB-TTL adapter:** `TX -> RX`, `RX -> TX`, `GND -> GND`, and power the relay board with 5 V DC.
- **Using a NodeMCU ESP8266 as a bridge:**
  1. Jumper **`RST`** to **`GND`** on the NodeMCU (holds the ESP8266 in reset so only its CH340 USB-UART chip is active).
  2. Connect NodeMCU **`RX`** -> Relay Board **`RX`**, **`TX`** -> **`TX`**, and **`GND`** -> **`GND`**.
  3. Supply 5 V DC to the relay board power header.

### B. Enter Download Mode

1. Hold the **`IO0` (`BOOT`)** button (or bridge `IO0` to `GND`).
2. Tap **`RST`** briefly while holding `IO0`.
3. Release `IO0` — the board is now in ROM Download Mode.

### C. Flash Partition Table, Firmware & Web UI

```bash
python tools/sh_build_flash.py --usb
```

This flashes the expanded OTA partition layout (`partitions_sh.csv`, 1.79 MB per OTA slot), firmware, and embedded React PWA in one step.

---

## 4. Wireless OTA Updates

After the initial USB flash, no cables or physical access are required:

```bash
# Build and upload firmware + web UI over Wi-Fi
python tools/sh_build_flash.py

# Fast web UI-only update (~15 s, no reboot)
python tools/sh_build_flash.py --ui-only
```

Manual web OTA is also available at `http://<controller-ip>/update` (default Admin password: `smarthome`; change it in **Admin → Security**, or hold physical **`BOOT`** for 10 s to reset to default).

---

## 5. Network & Ports

Assign a static DHCP lease on your router (reference IP: `192.168.1.20`).

| Port | Protocol | Purpose |
|---|---|---|
| `80` | TCP (HTTP) | Embedded React Web UI & REST API |
| `23` | TCP (Telnet) | Interactive diagnostic CLI console |
| `123` | UDP (NTP) | Network time synchronization |
| `80` / `443` | TCP (Outbound) | Optional Open-Meteo outdoor temperature fetch |

---

## 6. BLE Room Sensors & TelinkMiFlasher Guide

The controller uses passive NimBLE scanning to decode **BTHome v2** (unencrypted) and **PVVX Custom** BLE advertisements. No Bluetooth pairing is needed.

### Option A: Plug-and-Play (No Flashing Required)

- **Shelly BLU H&T** or **Shelly BLU H&T Display ZB**
  - Broadcasts unencrypted **BTHome v2** out of the box (verify encryption is disabled in the Shelly Smart Control app).
  - Power it on, open **Admin → Zones & Sensors** in the Smart Home Heating UI, pick its MAC address from the live BLE scan list, and assign it to a room.

### Option B: Xiaomi Mijia Sensors via TelinkMiFlasher

Supported models:
- **Xiaomi Mijia LYWSD03MMC** (classic square LCD)
- **Xiaomi Temperature & Humidity Monitor 3 Mini (`MJWSD06MMC`)** (Telink + Sensirion SHTV4)

Stock Xiaomi firmware encrypts BLE payloads. Flash the open-source **PVVX** firmware once (~30 seconds per sensor) directly from Chrome or Edge over Web Bluetooth:

1. Open **[pvvx TelinkMiFlasher](https://pvvx.github.io/ATC_MiThermometer/TelinkMiFlasher.html)** in Chrome/Edge on a laptop or Android phone with Bluetooth enabled.
2. Click **Connect**, select `LYWSD03MMC` (or `MJWSD06MMC`), and wait for `Connected`.
3. Click **Do Activation** to fetch the stock bind key (if prompted).
4. Select the latest **PVVX** firmware for your hardware revision and click **Start Flashing** (~20–30 s).
5. Once the sensor reboots, reconnect in TelinkMiFlasher and set **Advertising type** to **`BTHome v2`** (or **`Custom`**, unencrypted) with an advertising interval of ~2.5–5 s, then click **Send Config**.
6. In the Smart Home Heating UI (**Admin → Zones & Sensors**), the sensor appears immediately with live temperature, humidity, battery %, and RSSI — assign it to your zone and save.
