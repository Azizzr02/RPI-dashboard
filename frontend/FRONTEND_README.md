# BMS Frontend - React Dashboard

Real-time Battery Management System (BMS) dashboard built with React and TypeScript.

## 🎯 Features

- ✅ **Real-time Telemetry Display**
  - Current temperature with status indicators
  - Health status, thermal rate, cell voltage delta
  - Sensor status monitoring

- ✅ **Interactive Charts**
  - Temperature history with Recharts
  - Warning and critical threshold lines
  - Responsive and performant

- ✅ **Command Control Panel**
  - Reset system command
  - Fault injection for testing
  - Dynamic temperature threshold configuration
  - Sleep mode command

- ✅ **Event Log**
  - Real-time event monitoring
  - Color-coded severity levels (info, warning, error, critical)
  - Automatic event streaming via WebSocket

- ✅ **Live Connection Status**
  - Backend connectivity indicator
  - Auto-reconnection support
  - WebSocket status display

## 🚀 Quick Start

### Prerequisites
- Node.js 14+ installed
- Backend running on `http://localhost:8000` (or configured URL)

### Installation

```bash
cd frontend
npm install
```

### Configuration

Edit `.env` to set your backend URL:

```env
# Development (local)
REACT_APP_API_URL=http://localhost:8000

# Production (Raspberry Pi)
REACT_APP_API_URL=http://192.168.x.x:8000
```

### Start Development Server

```bash
npm start
```

The app will open at `http://localhost:3000`

### Build for Production

```bash
npm run build
```

## 📁 Project Structure

```
frontend/
├── src/
│   ├── services/
│   │   └── api.ts          # API client & WebSocket
│   ├── store/
│   │   └── bmsStore.ts     # Zustand state management
│   ├── components/
│   │   ├── Dashboard.tsx   # Main dashboard layout
│   │   ├── TelemetryCard.tsx # Telemetry display
│   │   ├── TemperatureChart.tsx # Chart component
│   │   ├── ControlPanel.tsx # Commands interface
│   │   └── EventLog.tsx    # Event history
│   ├── styles/
│   │   └── Dashboard.css   # Dashboard styling
│   ├── App.tsx             # Main app component
│   ├── App.css             # App styling
│   └── index.tsx           # Entry point
├── .env                    # Configuration
├── package.json
└── README.md
```

## 🔌 Backend Connection

### API Endpoints Used

| Method | Endpoint | Purpose |
|--------|----------|---------|
| GET | `/api/telemetry` | Fetch telemetry history |
| GET | `/api/frames` | Get CAN frames |
| GET | `/api/events` | Fetch system events |
| POST | `/api/commands/*` | Send control commands |
| WS | `/api/ws` | WebSocket stream |

### WebSocket Events

The frontend listens to these real-time events:

- **`temperature_update`** - New telemetry data
- **`frame_received`** - New CAN frame
- **`system_alert`** - System alerts/events
- **`connection_status`** - Backend connection status

## 🎨 UI Components

### TelemetryCard
Displays current BMS status with color-coded indicators:
- **Green**: Normal operation
- **Yellow**: Warning threshold reached
- **Red**: Critical threshold exceeded

### TemperatureChart
Real-time temperature graph with:
- Temperature line (red)
- Warning threshold line (yellow, dashed)
- Critical threshold line (red, dashed)
- Auto-scaling Y-axis

### ControlPanel
Interactive command interface:
- Quick action buttons (Reset, Fault Inject, Sleep)
- Temperature threshold configuration
- Real-time feedback messages

### EventLog
Scrollable list of recent events:
- Color-coded by severity
- Timestamp and event type
- Additional event data display

## 📦 Dependencies

- **react** - UI framework
- **react-dom** - DOM rendering
- **typescript** - Type safety
- **axios** - HTTP client
- **zustand** - State management
- **recharts** - Charting library

## 🔧 Advanced Configuration

### Environment Variables

```env
# Backend URL (required)
REACT_APP_API_URL=http://localhost:8000

# Optional: Add more as needed
REACT_APP_LOG_LEVEL=debug
REACT_APP_POLLING_INTERVAL=1000
```

### Customizing Appearance

Edit `src/styles/Dashboard.css` to customize:
- Colors and themes
- Layout and spacing
- Breakpoints for responsive design

## 🌐 Connecting to Raspberry Pi

When deploying to Raspberry Pi backend:

1. **Find RPi IP address**:
   ```bash
   hostname -I
   ```

2. **Update `.env`**:
   ```env
   REACT_APP_API_URL=http://192.168.1.100:8000
   # or with hostname
   REACT_APP_API_URL=http://rpi-hostname:8000
   ```

3. **Ensure backend is accessible**:
   ```bash
   # From your laptop
   curl http://192.168.1.100:8000/api/health
   ```

4. **Build for production**:
   ```bash
   npm run build
   ```

5. **Deploy** (optional):
   - Use `npm run build` and serve with any static server
   - Or deploy to Vercel, Netlify, GitHub Pages, etc.

## 🐛 Troubleshooting

### WebSocket Connection Failed
- ✓ Check backend is running
- ✓ Verify `REACT_APP_API_URL` in `.env`
- ✓ Check firewall/network connectivity
- ✓ Ensure WebSocket protocol (ws://) is allowed

### No Data Displaying
- ✓ Check browser console for errors
- ✓ Verify backend API is returning data
- ✓ Try fetching `/api/telemetry` in browser

### CORS Issues
- ✓ Backend already has CORS enabled (see `backend/api/main.py`)
- ✓ Verify API URL doesn't have trailing slash

## 📚 Learning Resources

- [React Docs](https://react.dev)
- [TypeScript Handbook](https://www.typescriptlang.org/docs/)
- [Zustand Store](https://github.com/pmndrs/zustand)
- [Axios Guide](https://axios-http.com/docs/intro)
- [Recharts Library](https://recharts.org/)

## 📝 Notes

- The app automatically retries WebSocket connection on disconnect
- All API calls include error handling and user feedback
- State is managed globally with Zustand for easy scaling
- Responsive design works on desktop, tablet, and mobile

---

**Built with ❤️ for BMS telemetry monitoring**
