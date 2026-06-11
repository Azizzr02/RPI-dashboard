# CAN-FD BMS Dashboard

Raspberry Pi supervisor and React dashboard for a CAN-FD Battery Management System test bench.

The platform receives CAN-FD telemetry frames from an STM32 node, decodes them with a DBC file, stores recent data, streams live updates through WebSocket, and allows the operator to send CAN-FD command frames back to the STM32.

## System Overview

- STM32 node: sends BMS telemetry on CAN-FD ID `0x100`.
- Raspberry Pi: receives CAN-FD frames through SocketCAN on `can0`.
- Backend: FastAPI application in `backend/api/main.py`.
- Frontend: React dashboard in `frontend/`.
- DBC file: `BMS_CANFD.dbc`.

Default CAN-FD timing:

- Arbitration bitrate: `500000` bit/s.
- Arbitration sample point: `65.625%`.
- Data bitrate: `2000000` bit/s.
- Data sample point: `68.75%`.
- CAN-FD mode: enabled.

## Hardware Requirements

- Raspberry Pi with Linux and SocketCAN support.
- MCP2517FD CAN-FD controller connected over SPI.
- CAN-FD transceiver connected to the bus.
- STM32 node with FDCAN configured for `500 kbit/s / 2 Mbit/s`.
- CANH/CANL wiring with proper termination.

## Software Requirements

On the Raspberry Pi:

- Python 3.
- `venv`.
- `can-utils`.
- Python packages from `backend/requirements.txt`.
- Linux CAN-FD interface configured as `can0`.

On the dashboard machine or Raspberry Pi:

- Node.js and npm.
- Frontend dependencies from `frontend/package.json`.

## Raspberry Pi CAN-FD Setup

Enable the MCP2517FD overlay in `/boot/firmware/config.txt`:

```txt
dtoverlay=mcp251xfd,spi0-0,interrupt=25,oscillator=40000000
```

Reboot the Raspberry Pi after changing the overlay:

```bash
sudo reboot
```

Install CAN tools:

```bash
sudo apt update
sudo apt install -y can-utils
```

Bring up the physical CAN-FD interface:

```bash
sudo ip link set can0 down
sudo ip link set can0 up type can bitrate 500000 sample-point 0.65625 dbitrate 2000000 dsample-point 0.6875 fd on restart-ms 100
```

Check the interface:

```bash
ip -details link show can0
```

Monitor traffic:

```bash
candump can0
```

You should see telemetry frames similar to:

```txt
can0  100  [08]  XX XX XX XX XX XX XX XX
```

## Backend Setup

From the project root on the Raspberry Pi:

```bash
cd /home/rpi/CAN-FD-BMS
python3 -m venv venv
source venv/bin/activate
pip install -r backend/requirements.txt
```

Start the backend:

```bash
sudo /home/rpi/CAN-FD-BMS/venv/bin/python -m uvicorn backend.api.main:app --host 0.0.0.0 --port 8000
```

Expected startup messages include:

```txt
BMS Backend starting up...
Opening can0 at 500000/2000000 bps
Bus initialized (CAN-FD, 500000/2000000 bps)
Starting CAN-FD listener on can0
Application startup complete.
```

Backend API:

- Health: `http://<raspberry-pi-ip>:8000/api/health`
- WebSocket: `ws://<raspberry-pi-ip>:8000/api/ws`
- Telemetry history: `http://<raspberry-pi-ip>:8000/api/telemetry`
- Recent CAN frames: `http://<raspberry-pi-ip>:8000/api/frames`

## Frontend Setup

Create or update `frontend/.env` with the Raspberry Pi backend address:

```txt
REACT_APP_API_URL=http://10.221.81.20:8000
```

Install dependencies:

```bash
cd frontend
npm install
```

Run the dashboard in development mode:

```bash
npm start
```

Build the production dashboard:

```bash
npm run build
```

The production output is generated in:

```txt
frontend/build
```

## Dashboard Usage

Open the dashboard in a browser. The dashboard connects to the Raspberry Pi backend through WebSocket and displays live CAN-FD data.

Main panels:

- Temperature card: latest decoded BMS temperature.
- Health Status card: Normal, Warning, Critical, or Fault state.
- Temperature Trend: live chart with warning and critical thresholds.
- Monitoring panel: latest CAN-FD telemetry frame details.
- CAN Frame Analyzer: two-channel protocol view.
- Decoded Frames table: recent frames with payload and decoded values.
- Command Control: buttons for sending command frames to the STM32.

CAN analyzer controls:

- `Open Analyzer`: open full-screen CAN-FD analyzer.
- `Older`: move to the previous buffered frame without changing zoom.
- `Newer`: move to the next buffered frame without changing zoom.
- Horizontal slider: scrub quickly between oldest and newest buffered frames.
- `+` / `-`: zoom in and out.
- `Pause`: freeze the visible capture.
- `Play`: resume live follow mode.
- `A` / `B`: place timing markers.
- `Clear`: remove timing markers.
- `Reset`: return to live follow view.

## Dashboard Screenshots

### Live Telemetry

The telemetry view shows the current temperature, health state, temperature rate, and live trend with warning and critical thresholds.

![Live telemetry dashboard](docs/images/telemetry.png)

### Command Control

The command panel sends CAN-FD control frames from the Raspberry Pi to the STM32 node.

![Command control panel](docs/images/commands-dashboard.png)

### CAN-FD Telemetry Frame

The analyzer expands a received telemetry frame and highlights CAN-FD protocol fields such as the control field, data phase, CRC, ACK, and EOF.

![Received CAN-FD frame](docs/images/received-frame.png)

### Command Transmission

The two-channel analyzer separates periodic telemetry frames on `STM32 -> RPi` from command frames on `RPi -> STM32`.

![Command sending in analyzer](docs/images/command-sending.png)

### Communication Interruption

The interruption test shows CAN-FD traffic before disconnection, the interruption interval, and recovery when communication resumes.

![CAN-FD communication interruption](docs/images/tx-interruption.png)

## Command Frames

The dashboard can send these CAN-FD command frames through the Raspberry Pi:

| Command | CAN ID | Purpose |
| --- | --- | --- |
| Reset | `0x101` | Clear active fault state and return to normal behavior |
| Fault Inject | `0x102` | Force a fault state for validation |
| TX Control | `0x103` | Enable or disable STM32 telemetry transmission |
| Set Thresholds | `0x106` | Update warning and critical temperature thresholds |
| Sleep | `0x107` | Request low-power mode |
| Acknowledge Fault | `0x108` | Acknowledge a fault code |

Command frames are shown on the analyzer channel `RPi -> STM32`. Telemetry frames are shown on `STM32 -> RPi`.

## Useful Test Commands

Check whether CAN-FD traffic is present:

```bash
candump can0
```

Check whether the backend port is already used:

```bash
sudo lsof -i :8000
```

Kill an old backend process:

```bash
sudo kill -9 <PID>
```

or:

```bash
sudo fuser -k 8000/tcp
```

Restart the backend after freeing the port:

```bash
sudo /home/rpi/CAN-FD-BMS/venv/bin/python -m uvicorn backend.api.main:app --host 0.0.0.0 --port 8000
```

## Virtual CAN-FD Testing

For software-only testing, use `vcan0` instead of `can0`.

```bash
sudo modprobe vcan
sudo ip link add dev vcan0 type vcan
sudo ip link set vcan0 mtu 72
sudo ip link set vcan0 up
```

Then set `CAN_INTERFACE = 'vcan0'` in `backend/core/bms_config.py`.

## Troubleshooting

If the dashboard does not update:

1. Check CAN traffic:

   ```bash
   candump can0
   ```

2. If `candump` shows frames but the dashboard is frozen, restart the backend.

3. If backend startup shows `address already in use`, free port `8000`:

   ```bash
   sudo fuser -k 8000/tcp
   ```

4. Check that `frontend/.env` points to the current Raspberry Pi IP address.

5. Rebuild the frontend after changing `frontend/.env`:

   ```bash
   cd frontend
   npm run build
   ```

## Important Files

- `backend/core/bms_config.py`: CAN-FD interface and timing configuration.
- `backend/core/frame_receiver.py`: SocketCAN receiver.
- `backend/core/frame_decoder.py`: DBC decoder.
- `backend/core/cmd_sender.py`: CAN-FD command sender.
- `backend/api/websocket.py`: live frame and telemetry streaming.
- `backend/api/routes.py`: REST API and command endpoints.
- `frontend/src/components/Dashboard.tsx`: dashboard, analyzer, frame table, and command UI.
- `frontend/src/App.tsx`: WebSocket event handling.
- `frontend/src/services/api.ts`: REST and WebSocket client.
- `frontend/src/store/bmsStore.ts`: dashboard state buffer.
- `BMS_CANFD.dbc`: CAN-FD message and signal definitions.

## Deployment Notes

When moving this version to the Raspberry Pi, update at least:

- `backend/`
- `frontend/src/`
- `frontend/package.json` and `frontend/package-lock.json` if dependencies changed
- `BMS_CANFD.dbc`
- `README.md`

Then install dependencies, rebuild the frontend, restart `can0`, and restart the backend.
