import React, { useEffect, useState } from 'react';
import { BMSWebSocket, telemetryApi, framesApi, eventsApi, systemApi } from './services/api';
import { useBMSStore } from './store/bmsStore';
import Dashboard from './components/Dashboard';
import './App.css';

const wsClient = new BMSWebSocket();

const normalizeFrame = (data: any) => ({
  ...data,
  timestamp: data.timestamp || Date.now() / 1000,
  can_id: typeof data.can_id === 'string' ? parseInt(data.can_id, 16) : data.can_id,
  dlc: data.dlc ?? (typeof data.data === 'string' ? data.data.trim().split(/\s+/).filter(Boolean).length : 0),
  data: typeof data.data === 'string' ? data.data.toUpperCase() : '',
  is_fd: Boolean(data.is_fd),
  decoded_signals: data.decoded_signals || data.decoded || {},
});

const App: React.FC = () => {
  const {
    setConnected,
    setTelemetryHistory,
    setRecentFrames,
    setRecentEvents,
    setCurrentTelemetry,
    addFrame,
    addEvent,
  } = useBMSStore();

  const [wsConnected, setWsConnected] = useState(false);

  useEffect(() => {
    const initializeApp = async () => {
      try {
        // Check backend health first
        console.log('Checking backend health...');
        try {
          await systemApi.health();
          console.log('✓ Backend is healthy');
        } catch (healthError) {
          console.warn('Backend health check failed:', healthError);
        }

        // Fetch initial data
        console.log('Fetching initial data...');
        const [telemetry, frames, events] = await Promise.all([
          telemetryApi.getHistory(24, 100).catch(() => []),
          framesApi.getRecent(50).catch(() => []),
          eventsApi.getRecent(7, 50).catch(() => []),
        ]);

        setTelemetryHistory(telemetry);
        setRecentFrames(frames.map(normalizeFrame));
        setRecentEvents(events);

        // Set latest telemetry as current
        if (telemetry.length > 0) {
          setCurrentTelemetry(telemetry[0]);
        }

        // Connect to WebSocket
        console.log('Connecting to WebSocket...');
        try {
          await wsClient.connect();
          setWsConnected(true);
          setConnected(true);

          // Setup WebSocket listeners
          wsClient.on('temperature_update', (data) => {
            setCurrentTelemetry({
              timestamp: data.timestamp || Date.now() / 1000,
              temperature: Number(data.temperature ?? 0),
              health_status: data.health_status || 'Unknown',
              temp_rate: Number(data.temp_rate ?? 0),
              cell_delta: Number(data.cell_delta ?? 0),
              sensor_status: data.sensor_status || 'Online',
            });
          });

          wsClient.on('frame_received', (data) => {
            addFrame(normalizeFrame(data));
          });

          wsClient.on('system_alert', (data) => {
            addEvent({
              timestamp: Date.now() / 1000,
              event_type: data.event_type || 'alert',
              severity: data.severity || 'warning',
              message: data.message,
            });
          });

          wsClient.on('connection_status', (data) => {
            setConnected(data.connected);
          });
        } catch (wsError) {
          console.warn('WebSocket connection failed, using REST API only:', wsError);
          setWsConnected(false);
          setConnected(true); // REST API still works
        }
      } catch (error) {
        console.error('Error initializing app:', error);
        setConnected(false);
      }
    };

    initializeApp();

    return () => {
      wsClient.disconnect();
    };
  }, [setConnected, setTelemetryHistory, setRecentFrames, setRecentEvents, setCurrentTelemetry, addFrame, addEvent]);

  return (
    <div className="App">
      <Dashboard transportLabel={wsConnected ? 'WebSocket Live CAN' : 'REST API'} />
    </div>
  );
};

export default App;
