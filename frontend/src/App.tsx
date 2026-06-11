import React, { useEffect, useRef, useState } from 'react';
import { BMSWebSocket, telemetryApi, framesApi, eventsApi, systemApi } from './services/api';
import { useBMSStore } from './store/bmsStore';
import Dashboard from './components/Dashboard';
import './App.css';

const wsClient = new BMSWebSocket();

const normalizeTimestamp = (timestamp: unknown) => {
  const value = Number(timestamp);
  if (!Number.isFinite(value) || value <= 0) return Date.now() / 1000;
  return value > 1_000_000_000_000 ? value / 1000 : value;
};

const pickSignal = (signals: Record<string, any>, ...names: string[]) => {
  const lowerMap = Object.fromEntries(Object.entries(signals).map(([key, value]) => [key.toLowerCase(), value]));
  for (const name of names) {
    if (signals[name] !== undefined) return signals[name];
    const value = lowerMap[name.toLowerCase()];
    if (value !== undefined) return value;
  }
  return undefined;
};

const normalizeHealth = (value: unknown, temperature = 0) => {
  const numeric = Number(value);
  if (Number.isFinite(numeric)) {
    return ['Normal', 'Warning', 'Critical', 'Fault'][numeric] || 'Fault';
  }
  const text = String(value || '').trim().toLowerCase();
  if (text === 'healthy' || text === 'ok') return 'Normal';
  if (text === 'falut') return 'Fault';
  if (['normal', 'warning', 'critical', 'fault'].includes(text)) {
    return text.charAt(0).toUpperCase() + text.slice(1);
  }
  if (temperature >= 60) return 'Critical';
  if (temperature >= 45) return 'Warning';
  return 'Normal';
};

const normalizeSensor = (value: unknown) => {
  const numeric = Number(value);
  if (Number.isFinite(numeric)) {
    return ['OK', 'Degraded', 'Failed', 'Reserved'][numeric] || 'Failed';
  }
  return String(value || 'OK');
};

const normalizeDecodedSignals = (signals: Record<string, any> = {}) => {
  const temperature = Number(pickSignal(signals, 'temperature', 'Temperature') ?? 0);
  const healthStatus = normalizeHealth(pickSignal(signals, 'health_status', 'Health_Status', 'HealthStatus'), temperature);
  return {
    ...signals,
    temperature,
    health_status: healthStatus,
    temp_rate: Number(pickSignal(signals, 'temp_rate', 'Temp_Rate', 'TempRate') ?? 0),
    cell_delta: Number(pickSignal(signals, 'cell_delta', 'Cell_Delta', 'CellDelta') ?? 0),
    sensor_status: normalizeSensor(pickSignal(signals, 'sensor_status', 'Sensor_Status', 'SensorStatus')),
  };
};

const normalizeFrame = (data: any) => {
  const decoded = normalizeDecodedSignals(data.decoded_signals || data.decoded || {});
  const direction = String(data.direction || (decoded as Record<string, any>).direction || 'rx').toLowerCase() === 'tx' ? 'tx' : 'rx';
  const clientReceivedAt = Date.now() / 1000;
  const timestamp = normalizeTimestamp(data.timestamp);
  const receivedAt = normalizeTimestamp(data.received_at ?? data.timestamp ?? clientReceivedAt);
  const serverLatencyMs = Number(data.latency_ms);
  return {
    ...data,
    timestamp,
    received_at: receivedAt,
    client_received_at: clientReceivedAt,
    latency_ms: Number.isFinite(serverLatencyMs)
      ? Math.max(0, serverLatencyMs)
      : Math.max(0, (receivedAt - timestamp) * 1000),
    can_id: typeof data.can_id === 'string' ? parseInt(data.can_id, 16) : data.can_id,
    dlc: data.dlc ?? (typeof data.data === 'string' ? data.data.trim().split(/\s+/).filter(Boolean).length : 0),
    data: typeof data.data === 'string' ? data.data.toUpperCase() : '',
    is_fd: Boolean(data.is_fd),
    direction,
    uid: data.uid || `${direction}-${timestamp.toFixed(6)}-${data.can_id}-${data.dlc}-${data.data}`,
    decoded_signals: { ...decoded, direction },
  };
};

const App: React.FC = () => {
  const setConnected = useBMSStore((state) => state.setConnected);
  const setTelemetryHistory = useBMSStore((state) => state.setTelemetryHistory);
  const appendTelemetry = useBMSStore((state) => state.appendTelemetry);
  const updateTelemetry = useBMSStore((state) => state.updateTelemetry);
  const setRecentFrames = useBMSStore((state) => state.setRecentFrames);
  const setRecentEvents = useBMSStore((state) => state.setRecentEvents);
  const setCurrentTelemetry = useBMSStore((state) => state.setCurrentTelemetry);
  const addFrame = useBMSStore((state) => state.addFrame);
  const addEvent = useBMSStore((state) => state.addEvent);
  const lastTelemetryPushAt = useRef(0);

  const [wsConnected, setWsConnected] = useState(false);

  useEffect(() => {
    const handleTemperatureUpdate = (data: any) => {
      const temperature = Math.round(Number(data.temperature ?? 0) * 10) / 10;
      const point = {
        timestamp: normalizeTimestamp(data.timestamp),
        temperature,
        health_status: normalizeHealth(data.health_status, temperature),
        temp_rate: Math.round(Number(data.temp_rate ?? 0) * 10) / 10,
        cell_delta: Math.round(Number(data.cell_delta ?? 0) * 10) / 10,
        sensor_status: normalizeSensor(data.sensor_status),
      };
      lastTelemetryPushAt.current = Date.now();
      updateTelemetry(point);
    };

    const handleTelemetryHistoryRecovered = (data: any) => {
      if (Array.isArray(data)) {
        data.forEach((point) => appendTelemetry(point));
      }
    };

    const handleFrameReceived = (data: any) => {
      const frame = normalizeFrame(data);
      addFrame(frame);
      (window as any).__latencies = (window as any).__latencies || [];
      (window as any).__latencies.push(frame.latency_ms ?? 0);
      if (frame.can_id === 0x100 && Date.now() - lastTelemetryPushAt.current > 900) {
        const point = {
          timestamp: frame.timestamp,
          temperature: Math.round(Number(frame.decoded_signals.temperature ?? 0) * 10) / 10,
          health_status: frame.decoded_signals.health_status,
          temp_rate: Math.round(Number(frame.decoded_signals.temp_rate ?? 0) * 10) / 10,
          cell_delta: Math.round(Number(frame.decoded_signals.cell_delta ?? 0) * 10) / 10,
          sensor_status: frame.decoded_signals.sensor_status,
        };
        updateTelemetry(point);
      }
    };

    const handleSystemAlert = (data: any) => {
      addEvent({
        timestamp: Date.now() / 1000,
        event_type: data.event_type || 'alert',
        severity: data.severity || 'warning',
        message: data.message,
      });
    };

    const handleConnectionStatus = (data: any) => {
      setConnected(data.connected);
    };

    const initializeApp = async () => {
      try {
        wsClient.on('temperature_update', handleTemperatureUpdate);
        wsClient.on('telemetry_history_recovered', handleTelemetryHistoryRecovered);
        wsClient.on('frame_received', handleFrameReceived);
        wsClient.on('system_alert', handleSystemAlert);
        wsClient.on('connection_status', handleConnectionStatus);

        const liveConnection = (async () => {
          console.log('Connecting to WebSocket...');
          try {
            await wsClient.connect();
            setWsConnected(true);
            setConnected(true);
          } catch (wsError) {
            console.warn('WebSocket connection failed, using REST API only:', wsError);
            setWsConnected(false);
            setConnected(true);
          }
        })();

        const initialData = (async () => {
          console.log('Checking backend health...');
          try {
            await systemApi.health();
            console.log('Backend is healthy');
          } catch (healthError) {
            console.warn('Backend health check failed:', healthError);
          }

          console.log('Fetching initial data...');
          const [telemetry, frames, events] = await Promise.all([
            telemetryApi.getHistory(24, 100).catch(() => []),
            framesApi.getRecent(50).catch(() => []),
            eventsApi.getRecent(7, 50).catch(() => []),
          ]);

          const liveState = useBMSStore.getState();
          if (liveState.telemetryHistory.length === 0) {
            setTelemetryHistory(telemetry);
          }
          if (liveState.recentFrames.length === 0) {
            setRecentFrames(frames.map(normalizeFrame));
          }
          setRecentEvents(events);

          if (telemetry.length > 0 && !liveState.currentTelemetry) {
            setCurrentTelemetry(telemetry[0]);
          }
        })();

        await Promise.all([liveConnection, initialData]);
      } catch (error) {
        console.error('Error initializing app:', error);
        setConnected(false);
      }
    };

    initializeApp();

    return () => {
      wsClient.off('temperature_update', handleTemperatureUpdate);
      wsClient.off('telemetry_history_recovered', handleTelemetryHistoryRecovered);
      wsClient.off('frame_received', handleFrameReceived);
      wsClient.off('system_alert', handleSystemAlert);
      wsClient.off('connection_status', handleConnectionStatus);
      wsClient.disconnect();
    };
  }, [setConnected, setTelemetryHistory, appendTelemetry, updateTelemetry, setRecentFrames, setRecentEvents, setCurrentTelemetry, addFrame, addEvent]);

  return (
    <div className="App">
      <Dashboard transportLabel={wsConnected ? 'WebSocket Live CAN' : 'REST API'} />
    </div>
  );
};

export default App;
