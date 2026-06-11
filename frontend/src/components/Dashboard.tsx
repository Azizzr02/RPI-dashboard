import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CartesianGrid,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { commandsApi, CANFrame, Telemetry } from '../services/api';
import { useBMSStore } from '../store/bmsStore';

type Severity = 'normal' | 'warning' | 'critical' | 'fault';

type CommandLog = {
  at: number;
  label: string;
  status: 'sent' | 'failed';
  detail: string;
};

const SEGULA = {
  primary: '#164564',
  primaryLight: '#2f7ca6',
  primarySoft: '#7fb4ce',
  surface: '#0b2230',
  surfaceRaised: '#102f40',
  surfaceDark: '#06141c',
  border: '#244657',
  text: '#f7fafc',
  muted: '#b6c5ce',
  steel: '#8fa6b5',
  danger: '#d72638',
  warning: '#d89b24',
  success: '#2e9d68',
  fault: '#b94073',
};

const FRAME_COLORS = [SEGULA.primarySoft, SEGULA.success, SEGULA.warning, SEGULA.danger, SEGULA.primaryLight, SEGULA.steel];
const formatHex = (id: number) => `0x${id.toString(16).toUpperCase().padStart(3, '0')}`;
const liveDotClass = (severity: Severity) =>
  severity === 'fault' ? 'bg-segula-fault' : severity === 'critical' ? 'bg-segula-red' : severity === 'warning' ? 'bg-segula-amber' : 'bg-segula-green';
const headerAccentClass = (accent: string) =>
  ({
    brand: 'text-segula-blueLight',
    neutral: 'text-segula-white',
    amber: 'text-segula-amber',
    danger: 'text-segula-red',
  }[accent] || 'text-segula-muted');

const frameColor = (canId: number) => FRAME_COLORS[Math.abs(canId) % FRAME_COLORS.length];
const formatTime = (timeUs: number) => {
  if (timeUs >= 1_000_000) return `${(timeUs / 1_000_000).toFixed(3)} s`;
  if (timeUs >= 1000) return `${(timeUs / 1000).toFixed(3)} ms`;
  return `${timeUs.toFixed(1)} us`;
};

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

const normalizeStatusText = (value: unknown, fallback: string) => {
  const text = String(value ?? fallback).trim();
  return text ? text.charAt(0).toUpperCase() + text.slice(1).toLowerCase() : fallback;
};

const normalizeHealthStatus = (value: unknown, temperature: number, warning: number, critical: number) => {
  const numeric = Number(value);
  if (Number.isFinite(numeric)) return ['Normal', 'Warning', 'Critical', 'Fault'][numeric] || 'Fault';
  const text = String(value || '').trim().toLowerCase();
  if (text === 'healthy' || text === 'ok') return 'Normal';
  if (text === 'falut') return 'Fault';
  if (['normal', 'warning', 'critical', 'fault'].includes(text)) return normalizeStatusText(text, 'Normal');
  if (temperature >= critical) return 'Critical';
  if (temperature >= warning) return 'Warning';
  return 'Normal';
};

const severityFromStatus = (status: string, temperature: number, warning: number, critical: number): Severity => {
  const normalized = status.toLowerCase();
  if (normalized === 'fault') return 'fault';
  if (normalized === 'critical' || temperature >= critical) return 'critical';
  if (normalized === 'warning' || temperature >= warning) return 'warning';
  return 'normal';
};

const normalizeSensorStatus = (value: unknown) => {
  const numeric = Number(value);
  if (Number.isFinite(numeric)) return ['OK', 'Degraded', 'Failed', 'Reserved'][numeric] || 'Failed';
  return normalizeStatusText(value, 'OK');
};

const getFrameSignals = (frame?: CANFrame, warning = 45, critical = 60) => {
  const signals = frame?.decoded_signals || {};
  const temperature = Number(pickSignal(signals, 'temperature', 'Temperature') ?? 0);
  const tempRate = Number(pickSignal(signals, 'temp_rate', 'Temp_Rate', 'TempRate') ?? 0);
  const cellDelta = Number(pickSignal(signals, 'cell_delta', 'Cell_Delta', 'CellDelta') ?? 0);
  const healthStatus = normalizeHealthStatus(pickSignal(signals, 'health_status', 'Health_Status', 'HealthStatus'), temperature, warning, critical);
  const sensorStatus = normalizeSensorStatus(pickSignal(signals, 'sensor_status', 'Sensor_Status', 'SensorStatus'));
  const crc = String(pickSignal(signals, 'crc', 'CRC') ?? 'OK');

  return {
    temperature,
    tempRate,
    cellDelta,
    healthStatus,
    sensorStatus,
    crc,
    severity: severityFromStatus(healthStatus, temperature, warning, critical),
  };
};

const getTelemetrySignals = (telemetry: Telemetry | null, warning: number, critical: number) => {
  const temperature = telemetry?.temperature ?? 0;
  const healthStatus = normalizeHealthStatus(telemetry?.health_status, temperature, warning, critical);
  return {
    temperature,
    tempRate: telemetry?.temp_rate ?? 0,
    cellDelta: telemetry?.cell_delta ?? 0,
    healthStatus,
    sensorStatus: normalizeSensorStatus(telemetry?.sensor_status),
    severity: severityFromStatus(healthStatus, temperature, warning, critical),
  };
};

const frameSignature = (frame: CANFrame) => {
  if (frame.uid) return frame.uid;
  const signals = frame.decoded_signals || {};
  return [
    frame.direction || signals.direction || 'rx',
    frame.can_id,
    frame.dlc,
    frame.data,
    signals.command || '',
    signals.crc || signals.CRC || '',
  ].join('|');
};

const dedupeConsecutiveFrames = (frames: CANFrame[]) => frames.filter((frame, index) => {
  if (index === 0) return true;
  const previous = frames[index - 1];
  return frameSignature(frame) !== frameSignature(previous) || Math.abs(frame.timestamp - previous.timestamp) > 0.08;
});

const formatLatency = (frameOrTimestamp: CANFrame | number) => {
  if (typeof frameOrTimestamp !== 'number' && Number.isFinite(frameOrTimestamp.latency_ms)) {
    return `${Math.max(0, frameOrTimestamp.latency_ms ?? 0).toFixed(1)} ms`;
  }
  const timestamp = typeof frameOrTimestamp === 'number'
    ? frameOrTimestamp
    : frameOrTimestamp.received_at ?? frameOrTimestamp.client_received_at ?? frameOrTimestamp.timestamp;
  const reference = typeof frameOrTimestamp === 'number' ? timestamp : frameOrTimestamp.timestamp;
  const latencyMs = Math.max(0, (normalizeTimestamp(timestamp) - normalizeTimestamp(reference)) * 1000);
  if (latencyMs >= 10_000) return `${(latencyMs / 1000).toFixed(1)} s`;
  return `${latencyMs.toFixed(1)} ms`;
};

const normalizeFrame = (frame: CANFrame, index: number): CANFrame => ({
  ...frame,
  uid: frame.uid || `${frame.direction || frame.decoded_signals?.direction || 'rx'}-${normalizeTimestamp(frame.timestamp).toFixed(6)}-${frame.can_id}-${frame.dlc}-${frame.data}-${index}`,
  timestamp: normalizeTimestamp(frame.timestamp),
  received_at: normalizeTimestamp(frame.received_at ?? frame.timestamp),
  client_received_at: normalizeTimestamp(frame.client_received_at ?? frame.received_at ?? frame.timestamp),
  latency_ms: Number.isFinite(frame.latency_ms)
    ? Math.max(0, frame.latency_ms ?? 0)
    : Math.max(0, (normalizeTimestamp(frame.received_at ?? frame.timestamp) - normalizeTimestamp(frame.timestamp)) * 1000),
  can_id: frame.can_id,
  dlc: frame.dlc,
  data: frame.data,
  is_fd: frame.is_fd,
  direction: frame.direction,
  decoded_signals: {
    sequence: index,
    ...frame.decoded_signals,
  },
});

const getSeverity = (telemetry: Telemetry | null, warning: number, critical: number): Severity => {
  return getTelemetrySignals(telemetry, warning, critical).severity;
};

const Dashboard: React.FC<{ transportLabel?: string }> = ({ transportLabel = 'REST API' }) => {
  const telemetryHistory = useBMSStore((state) => state.telemetryHistory);
  const recentFrames = useBMSStore((state) => state.recentFrames);
  const warningThreshold = useBMSStore((state) => state.warningThreshold);
  const criticalThreshold = useBMSStore((state) => state.criticalThreshold);
  const setThresholds = useBMSStore((state) => state.setThresholds);
  const selectedFrame = useBMSStore((state) => state.selectedFrame);
  const setSelectedFrame = useBMSStore((state) => state.setSelectedFrame);
  const addFrame = useBMSStore((state) => state.addFrame);
  const txEnabled = useBMSStore((state) => state.txEnabled);
  const setTxEnabled = useBMSStore((state) => state.setTxEnabled);

  const [commandLog, setCommandLog] = useState<CommandLog[]>([]);
  const [toast, setToast] = useState<string>('');
  const [mode, setMode] = useState<'live' | 'recorded'>('live');
  const [analyzerOpen, setAnalyzerOpen] = useState(false);
  const [draftWarning, setDraftWarning] = useState(warningThreshold.toString());
  const [draftCritical, setDraftCritical] = useState(criticalThreshold.toString());

  const frames = useMemo(() => dedupeConsecutiveFrames(recentFrames.map(normalizeFrame)).slice(0, 1000), [recentFrames]);
  const decodedFrames = useMemo(() => frames.slice(0, 40), [frames]);
  const latestTelemetryFrame = useMemo(() => frames.find(isRxTelemetryFrame), [frames]);
  const selectedInFrames = selectedFrame
    ? frames.find((item) => sameAnalyzerFrame(item, selectedFrame))
    : undefined;
  const selected = selectedInFrames || latestTelemetryFrame || selectedFrame || frames[0];
  const latestFrame = frames[0];
  const latestRxFrame = latestTelemetryFrame || latestFrame;
  const fps = Math.min(99, Math.max(0, frames.length));
  const latencyText = latestRxFrame ? formatLatency(latestRxFrame) : '0.0 ms';
  const errorCount = frames.filter((frame) => getFrameSignals(frame, warningThreshold, criticalThreshold).crc.toUpperCase() === 'WARN').length;
  const commandValid = Number(draftWarning) > -40 && Number(draftWarning) < Number(draftCritical);

  const chartData = useMemo(() => telemetryHistory.slice(-80).map((point, i) => (
    {
      time: i,
      timestamp: point.timestamp,
      temperature: Number(point.temperature.toFixed(1)),
      warning: warningThreshold,
      critical: criticalThreshold,
    }
  )), [criticalThreshold, telemetryHistory, warningThreshold]);

  const makeTxCommandFrame = useCallback((detail: string): CANFrame | null => {
    const idMatch = detail.match(/0x[0-9a-fA-F]+/);
    if (!idMatch) return null;
    const canId = Number.parseInt(idMatch[0], 16);
    const bytes =
      canId === 0x103 ? [detail.includes('enable=1') ? 1 : 0] :
      canId === 0x106 ? (() => {
        const warnRaw = Math.round(Number(draftWarning) * 10);
        const critRaw = Math.round(Number(draftCritical) * 10);
        return [warnRaw & 0xFF, (warnRaw >> 8) & 0xFF, critRaw & 0xFF, (critRaw >> 8) & 0xFF, 0, 0];
      })() :
      canId === 0x108 ? [0] :
      [];
    const timestamp = Date.now() / 1000;
    return {
      uid: `local-tx-${timestamp.toFixed(6)}-${canId}`,
      timestamp,
      can_id: canId,
      dlc: bytes.length,
      data: bytes.map((byte) => byte.toString(16).toUpperCase().padStart(2, '0')).join(' '),
      is_fd: true,
      direction: 'tx',
      decoded_signals: { direction: 'tx', command: detail, crc: 'OK' },
    };
  }, [draftCritical, draftWarning]);

  const runCommand = async (label: string, detail: string, handler: () => Promise<unknown>, optimistic?: () => void) => {
    optimistic?.();
    try {
      await handler();
      setToast(`${label} sent`);
      setCommandLog((items) => [{ at: Date.now(), label, status: 'sent' as const, detail }, ...items].slice(0, 5));
    } catch {
      const txFrame = makeTxCommandFrame(detail);
      if (txFrame) addFrame(txFrame);
      setToast(`${label} queued locally`);
      setCommandLog((items) => [{ at: Date.now(), label, status: 'failed' as const, detail: `${detail} (backend unavailable)` }, ...items].slice(0, 5));
    }
    window.setTimeout(() => setToast(''), 2600);
  };

  const applyThresholds = () => {
    if (!commandValid) return;
    const warning = Number(draftWarning);
    const critical = Number(draftCritical);
    runCommand('CMD_Thresholds', '0x106 warning/critical update', () => commandsApi.setThresholds(warning, critical), () =>
      setThresholds(warning, critical),
    );
  };

  const selectFrameAndLocate = useCallback((frame: CANFrame) => {
    setSelectedFrame(frame);
  }, [setSelectedFrame]);

  return (
    <div className="min-h-screen p-3 text-segula-white sm:p-5 xl:p-6">
      <header className="mb-4 flex max-w-full flex-col gap-3 overflow-hidden rounded-md border border-segula-line bg-segula-navyPanel/92 px-4 py-3 shadow-panel backdrop-blur lg:flex-row lg:items-center lg:justify-between">
        <div className="min-w-0">
          <div className="text-[11px] font-bold uppercase tracking-[0.16em] text-segula-blueLight">SEGULA TECHNOLOGIES</div>
          <h1 className="mt-1 max-w-full break-words text-xl font-black leading-tight tracking-normal text-segula-white sm:text-2xl lg:text-3xl">BMS TELEMETRY DASHBOARD</h1>
          <div className="mt-1 font-mono text-[11px] uppercase tracking-[0.12em] text-segula-steel">BMS CAN-FD Workbench</div>
        </div>
        <div className="grid w-full grid-cols-2 gap-2 font-mono text-xs sm:grid-cols-3 lg:w-auto xl:grid-cols-5">
          <HeaderStat label="Mode" value={mode.toUpperCase()} accent="brand" />
          <HeaderStat label="Frames" value={String(frames.length)} accent="neutral" />
          <HeaderStat label="FPS" value={fps.toFixed(0)} accent="neutral" />
          <HeaderStat label="Latency" value={latencyText} accent="amber" />
          <HeaderStat label="Errors" value={String(errorCount)} accent="danger" />
        </div>
        <div className="flex items-center gap-2">
          <LiveStatusDot />
          <span className="font-mono text-xs text-segula-muted">{transportLabel}</span>
          <select
            value={mode}
            onChange={(event) => setMode(event.target.value as 'live' | 'recorded')}
            className="rounded border border-segula-line bg-segula-graphite px-2 py-1 text-xs text-segula-white outline-none focus:border-segula-blueLight"
          >
            <option value="live">Live</option>
            <option value="recorded">Recorded</option>
          </select>
        </div>
      </header>

      {toast && <div className="fixed right-5 top-5 z-50 rounded border border-segula-blue bg-segula-navyRaised px-4 py-3 text-sm text-segula-white shadow-panel">{toast}</div>}

      <section className="mb-4 grid gap-3 md:grid-cols-2 xl:grid-cols-6">
        <TemperatureMetricCard />
        <HealthMetricCard />
        <TempRateMetricCard />
        <CellDeltaMetricCard />
        <SensorMetricCard />
        <TxMetricCard />
      </section>

      <section className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(520px,0.7fr)]">
        <section className="rounded-md border border-segula-line bg-segula-navyPanel/92 p-4 shadow-panel">
          <div className="mb-3 flex items-center justify-between">
            <div>
              <h2 className="text-sm font-bold uppercase tracking-[0.14em] text-segula-white">Temperature Trend</h2>
              <p className="font-mono text-xs text-segula-steel">Live BMS temperature with active thresholds</p>
            </div>
            <span className="font-mono text-xs text-segula-steel">10 Hz buffer</span>
          </div>
          <div className="h-[420px] xl:h-[560px]">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart
                data={chartData}
              >
                <CartesianGrid stroke="rgba(143,166,181,0.18)" strokeDasharray="3 8" />
                <XAxis dataKey="time" tick={{ fill: SEGULA.steel, fontSize: 10 }} stroke={SEGULA.border} />
                <YAxis domain={[-40, 120]} ticks={[-40, 0, 40, 80, 120]} stroke={SEGULA.border} tick={{ fill: SEGULA.steel, fontSize: 11 }} />
                <Tooltip content={<TemperatureTooltip />} cursor={{ stroke: SEGULA.primarySoft }} />
                <ReferenceLine y={warningThreshold} stroke={SEGULA.warning} strokeDasharray="6 5" label={{ value: `${warningThreshold}C`, fill: SEGULA.warning, fontSize: 10 }} />
                <ReferenceLine y={criticalThreshold} stroke={SEGULA.danger} strokeDasharray="6 5" label={{ value: `${criticalThreshold}C`, fill: SEGULA.danger, fontSize: 10 }} />
                <Line type="monotone" dataKey="temperature" stroke={SEGULA.primarySoft} strokeWidth={2.5} dot={false} activeDot={{ r: 5, fill: SEGULA.text, stroke: SEGULA.primarySoft }} isAnimationActive={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
          <div className="mt-3 rounded border border-segula-line bg-segula-graphite/70 px-3 py-2 font-mono text-xs text-segula-muted">
            Active thresholds: warning {warningThreshold}\u00b0C / critical {criticalThreshold}\u00b0C
          </div>
        </section>

        <section className="rounded-md border border-segula-line bg-segula-navyPanel/92 p-4 shadow-panel">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-sm font-bold uppercase tracking-[0.14em] text-segula-white">Monitoring</h2>
            <button className="rounded border border-segula-blue bg-segula-navy px-3 py-1.5 text-sm font-bold text-white transition hover:bg-segula-blue" onClick={() => setAnalyzerOpen(true)}>
              Open Analyzer
            </button>
          </div>
          <div className="grid gap-3">
            <FrameDetails frame={latestRxFrame} latency={latencyText} warning={warningThreshold} critical={criticalThreshold} />
            <div className="rounded border border-segula-line bg-segula-graphite/70 px-3 py-2 font-mono text-xs text-segula-muted">
              Latest telemetry {latestRxFrame ? formatHex(latestRxFrame.can_id) : 'waiting'} / buffered {frames.length} / decoded {decodedFrames.length}
            </div>
          </div>
        </section>
      </section>

      {analyzerOpen && (
        <div className="fixed inset-0 z-40 overflow-auto bg-segula-navyDark text-segula-white">
          <div className="sticky top-0 z-50 flex flex-wrap items-center justify-between gap-3 border-b border-segula-line bg-segula-navyDark/95 px-4 py-3 backdrop-blur">
            <div>
              <h2 className="text-sm font-bold uppercase tracking-[0.14em]">CAN Frame Analyzer</h2>
              <p className="font-mono text-xs text-segula-steel">Live capture with decoded frames and timing tools</p>
            </div>
            <button className="rounded border border-segula-line bg-segula-graphite px-3 py-1.5 text-sm transition hover:border-segula-blueLight" onClick={() => setAnalyzerOpen(false)}>
              Close
            </button>
          </div>
          <main className="p-3 sm:p-4">
            <section className="rounded-md border border-segula-line bg-segula-navyPanel/92 shadow-panel">
          <LogicAnalyzerView
            frames={frames}
            selected={selected}
            onSelectFrame={selectFrameAndLocate}
          />

          <FrameTimeline frames={frames} selected={selected} onSelect={selectFrameAndLocate} />
            </section>
            <section className="mt-4 grid gap-4 xl:grid-cols-[minmax(0,1.2fr)_minmax(420px,0.45fr)]">
              <DecodedFrames
                frames={decodedFrames}
                selected={selected}
                onSelect={selectFrameAndLocate}
                warning={warningThreshold}
                critical={criticalThreshold}
              />
              <FrameDetails frame={selected} latency={selected ? formatLatency(selected) : latencyText} warning={warningThreshold} critical={criticalThreshold} />
            </section>
          </main>
        </div>
      )}

      <section className="mt-4">
        <CommandPanel
          txEnabled={txEnabled}
          setTxEnabled={setTxEnabled}
          runCommand={runCommand}
          draftWarning={draftWarning}
          draftCritical={draftCritical}
          setDraftWarning={setDraftWarning}
          setDraftCritical={setDraftCritical}
          applyThresholds={applyThresholds}
          commandValid={commandValid}
          activeWarning={warningThreshold}
          activeCritical={criticalThreshold}
        />
      </section>

      <footer className="mt-4 rounded-md border border-segula-line bg-segula-navyPanel/92 px-4 py-3 shadow-panel">
        <div className="mb-2 text-xs font-bold uppercase tracking-[0.14em] text-segula-steel">Command Results</div>
        <div className="grid gap-2 md:grid-cols-5">
          {commandLog.length === 0 ? (
            <div className="font-mono text-xs text-segula-steel">No commands sent this session.</div>
          ) : (
            commandLog.map((item) => (
              <div key={`${item.at}-${item.label}`} className="rounded border border-segula-line bg-segula-graphite/70 p-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-segula-white">{item.label}</span>
                  <span className={item.status === 'sent' ? 'text-xs text-segula-green' : 'text-xs text-segula-amber'}>{item.status}</span>
                </div>
                <div className="mt-1 font-mono text-[11px] text-segula-steel">{new Date(item.at).toLocaleTimeString()}</div>
                <div className="mt-1 text-[11px] text-segula-muted">{item.detail}</div>
              </div>
            ))
          )}
        </div>
      </footer>
    </div>
  );
};

const HeaderStat: React.FC<{ label: string; value: string; accent: string }> = React.memo(({ label, value, accent }) => (
  <div className="min-w-[7.75rem] rounded border border-segula-line bg-segula-graphite/70 px-3 py-2">
    <div className="text-[10px] uppercase tracking-[0.14em] text-segula-steel">{label}</div>
    <div className={`${headerAccentClass(accent)} mt-1 min-w-[7ch] whitespace-nowrap text-sm font-bold tabular-nums`}>{value}</div>
  </div>
));

const LiveStatusDot: React.FC = React.memo(() => {
  const telemetry = useBMSStore((state) => state.currentTelemetry);
  const warning = useBMSStore((state) => state.warningThreshold);
  const critical = useBMSStore((state) => state.criticalThreshold);
  const severity = getSeverity(telemetry, warning, critical);
  return <span className={`blink h-2.5 w-2.5 rounded-full ${liveDotClass(severity)}`} />;
});

const TemperatureTooltip: React.FC<any> = ({ active, payload }) => {
  if (!active || !payload?.length) return null;
  const point = payload[0].payload;
  return (
    <div className="rounded border border-segula-line bg-segula-navyDark/95 p-3 font-mono text-xs shadow-panel">
      <div className="text-segula-blueLight">{Number(point.temperature).toFixed(1)} C</div>
      <div className="text-segula-steel">{new Date(point.timestamp * 1000).toLocaleTimeString()}</div>
    </div>
  );
};

type AnalyzerLane = 'stmToRpi' | 'rpiToStm';

type AnalyzerHit = {
  frame: CANFrame;
  lane: AnalyzerLane;
  startUs: number;
  endUs: number;
  startX: number;
  endX: number;
  topY: number;
  bottomY: number;
};

type AnalyzerField = {
  label: string;
  from: number;
  to: number;
  color: string;
};

const clampNumber = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
const MAX_ANALYZER_WINDOW_US = 100_000_000;
const MIN_ANALYZER_WINDOW_US = 20;
const CAN_NOMINAL_BIT_US = 2; // 500 kbit/s arbitration phase
const CAN_FD_DATA_BIT_US = 0.5; // 2 Mbit/s CAN-FD data phase when BRS=1
const frameLane = (frame: CANFrame): AnalyzerLane => {
  const direction = String(frame.direction || frame.decoded_signals?.direction || '').toLowerCase();
  if (direction === 'tx' || direction === 'rpi_to_stm') return 'rpiToStm';
  if (direction === 'rx' || direction === 'stm_to_rpi') return 'stmToRpi';
  return frame.can_id >= 0x101 && frame.can_id <= 0x108 ? 'rpiToStm' : 'stmToRpi';
};
const isRxTelemetryFrame = (frame?: CANFrame) => Boolean(frame && frame.can_id === 0x100 && frameLane(frame) === 'stmToRpi');
const payloadBytes = (data: string) => (data.match(/[0-9a-fA-F]{2}/g) || []).map((byte) => Number.parseInt(byte, 16));
const dlcToByteLength = (dlc: number, isFd: boolean) => {
  if (!isFd) return clampNumber(dlc, 0, 8);
  const fdLengths = [0, 1, 2, 3, 4, 5, 6, 7, 8, 12, 16, 20, 24, 32, 48, 64];
  return fdLengths[clampNumber(dlc, 0, 15)] ?? 0;
};
const crcValue = (frame: CANFrame, width: number) => {
  const raw = String(frame.decoded_signals?.crc ?? frame.decoded_signals?.CRC ?? '').trim();
  if (raw && raw.toUpperCase() !== 'OK' && /^0x[0-9a-f]+$/i.test(raw)) return raw.toUpperCase();
  const bytes = payloadBytes(frame.data);
  const mask = (1 << Math.min(width, 30)) - 1;
  const value = bytes.reduce((acc, byte) => ((acc << 5) ^ byte ^ frame.can_id) & mask, frame.dlc & mask);
  return `0x${value.toString(16).toUpperCase().padStart(Math.ceil(width / 4), '0')}`;
};
const crcBits = (frame: CANFrame, width: number) => Number.parseInt(crcValue(frame, width).replace(/^0x/i, ''), 16)
  .toString(2)
  .padStart(width, '0')
  .slice(-width);
const buildAnalyzerFrame = (frame: CANFrame): { bits: string; fields: AnalyzerField[] } => {
  const fields: AnalyzerField[] = [];
  let bits = '';
  const addField = (label: string, fieldBits: string, color: string) => {
    if (!fieldBits) return;
    const from = bits.length;
    bits += fieldBits;
    fields.push({ label, from, to: bits.length, color });
  };
  const idBits = frame.can_id.toString(2).padStart(11, '0').slice(-11);
  const dlc = clampNumber(frame.dlc, 0, 15);
  const dlcBits = dlc.toString(2).padStart(4, '0');
  const bytes = payloadBytes(frame.data).slice(0, dlcToByteLength(dlc, frame.is_fd));
  const dataBits = bytes.map((byte) => byte.toString(2).padStart(8, '0')).join('').padEnd(dlcToByteLength(dlc, frame.is_fd) * 8, '0');
  const brs = String(frame.decoded_signals?.brs ?? frame.decoded_signals?.BRS ?? '1') === '0' ? '0' : '1';
  const esi = String(frame.decoded_signals?.esi ?? frame.decoded_signals?.ESI ?? '0') === '1' ? '1' : '0';
  const crcWidth = frame.is_fd ? (bytes.length > 16 ? 21 : 17) : 15;

  addField('SOF', '0', SEGULA.warning);
  addField(`ID ${formatHex(frame.can_id)}`, idBits, SEGULA.primarySoft);
  if (frame.is_fd) {
    addField(`CAN-FD CTRL RRS=1 IDE=0 FDF=1 res=0 BRS=${brs} ESI=${esi}`, `1010${brs}${esi}`, SEGULA.steel);
  } else {
    addField('RTR', '0', SEGULA.steel);
    addField('IDE', '0', SEGULA.steel);
    addField('r0', '0', SEGULA.steel);
  }
  addField(`DLC ${frame.dlc}`, dlcBits, SEGULA.primaryLight);
  addField(`${frame.is_fd && brs === '1' ? 'DATA PHASE ' : ''}DATA ${bytes.length ? bytes.map((byte) => byte.toString(16).toUpperCase().padStart(2, '0')).join(' ') : '--'}`, dataBits, SEGULA.primary);
  addField(`${frame.is_fd ? `CRC${crcWidth}` : 'CRC15'} ${crcValue(frame, crcWidth)}`, crcBits(frame, crcWidth), SEGULA.danger);
  addField('CRC DEL', '1', SEGULA.danger);
  addField('ACK SLOT/DEL', '01', SEGULA.success);
  addField('EOF', '1111111', SEGULA.border);
  return { bits, fields };
};
const frameBits = (frame: CANFrame) => {
  return buildAnalyzerFrame(frame).bits;
};
const hasFdBitRateSwitch = (frame: CANFrame) => frame.is_fd && String(frame.decoded_signals?.brs ?? frame.decoded_signals?.BRS ?? '1') !== '0';
const bitDurationForIndex = (frame: CANFrame, bitIndex: number, totalBits: number) => {
  if (!hasFdBitRateSwitch(frame)) return CAN_NOMINAL_BIT_US;
  const dataPhaseStartBit = 17; // SOF + 11-bit ID + RRS/IDE/FDF/res/BRS stay at arbitration rate.
  const dataPhaseEndBit = Math.max(dataPhaseStartBit, totalBits - 9); // ACK delimiter + EOF return to arbitration rate.
  return bitIndex >= dataPhaseStartBit && bitIndex < dataPhaseEndBit ? CAN_FD_DATA_BIT_US : CAN_NOMINAL_BIT_US;
};
const frameBitOffsetsUs = (frame: CANFrame, totalBits = frameBits(frame).length) => {
  const offsets = [0];
  for (let bitIndex = 0; bitIndex < totalBits; bitIndex += 1) {
    offsets.push(offsets[bitIndex] + bitDurationForIndex(frame, bitIndex, totalBits));
  }
  return offsets;
};
const frameDurationUs = (frame: CANFrame) => {
  const bits = frameBits(frame);
  const offsets = frameBitOffsetsUs(frame, bits.length);
  return offsets[offsets.length - 1] ?? 0;
};
const frameCenterUs = (frame: CANFrame) => frame.timestamp * 1_000_000 + frameDurationUs(frame) * 0.5;
const sameAnalyzerFrame = (a?: CANFrame, b?: CANFrame) => (
  Boolean(a && b)
  && (a?.uid && b?.uid
    ? a.uid === b.uid
    : a?.timestamp === b?.timestamp
  && a?.can_id === b?.can_id
  && a?.dlc === b?.dlc
  && a?.data === b?.data
  && frameLane(a!) === frameLane(b!))
);
const formatAnalyzerTime = (timeUs: number, originUs: number) => `+${formatTime(Math.max(0, timeUs - originUs))}`;

const LogicAnalyzerView: React.FC<{
  frames: CANFrame[];
  selected?: CANFrame;
  onSelectFrame: (frame: CANFrame) => void;
}> = React.memo(({ frames, selected, onSelectFrame }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const shellRef = useRef<HTMLDivElement | null>(null);
  const framesRef = useRef<CANFrame[]>(frames);
  const selectedRef = useRef<CANFrame | undefined>(selected);
  const selectRef = useRef(onSelectFrame);
  const frozenFrames = useRef<CANFrame[]>(frames);
  const hitRef = useRef<AnalyzerHit[]>([]);
  const scaleRef = useRef({
    labelWidth: 176,
    plotWidth: 1,
    windowUs: MAX_ANALYZER_WINDOW_US,
    viewStartUs: 0,
    originUs: 0,
    captureStartUs: 0,
    captureEndUs: 0,
  });
  const stateRef = useRef({
    playing: true,
    followLatest: true,
    windowUs: MAX_ANALYZER_WINDOW_US,
    viewStartUs: 0,
    cursorTimeUs: 0,
    markerAUs: null as number | null,
    markerBUs: null as number | null,
  });
  const lastPinchDist = useRef<number | null>(null);
  const [view, setView] = useState({
    playing: true,
    windowUs: stateRef.current.windowUs,
    cursorLabel: '+0.0 us',
    markerDelta: '',
    visibleCount: 0,
    scrollPercent: 0,
  });

  const publishView = useCallback((patch: Partial<typeof view>) => {
    setView((current) => ({ ...current, ...patch }));
  }, []);

  const zoomAt = useCallback((factor: number, clientX?: number) => {
    const shell = shellRef.current;
    const { labelWidth, plotWidth, windowUs, viewStartUs } = scaleRef.current;
    const rect = shell?.getBoundingClientRect();
    const shouldCenterCursor = !stateRef.current.playing && stateRef.current.cursorTimeUs > 0;
    const relativeX = shouldCenterCursor
      ? 0.5
      : rect && clientX !== undefined
      ? clampNumber((clientX - rect.left - labelWidth) / plotWidth, 0.02, 0.98)
      : stateRef.current.cursorTimeUs
        ? clampNumber((stateRef.current.cursorTimeUs - viewStartUs) / windowUs, 0.02, 0.98)
        : 0.5;
    const anchorTimeUs = shouldCenterCursor ? stateRef.current.cursorTimeUs : viewStartUs + relativeX * windowUs;
    const nextWindowUs = clampNumber(windowUs / factor, MIN_ANALYZER_WINDOW_US, MAX_ANALYZER_WINDOW_US);
    stateRef.current.windowUs = nextWindowUs;
    stateRef.current.viewStartUs = anchorTimeUs - relativeX * nextWindowUs;
    stateRef.current.followLatest = stateRef.current.playing;
    publishView({ windowUs: nextWindowUs });
  }, [publishView]);

  const panBy = useCallback((delta: number) => {
    stateRef.current.viewStartUs += stateRef.current.windowUs * 0.18 * delta;
    stateRef.current.followLatest = false;
  }, []);

  const seekPercent = useCallback((percent: number) => {
    const sourceFrames = stateRef.current.playing ? framesRef.current : frozenFrames.current;
    const ordered = sourceFrames
      .filter((frame) => Number.isFinite(frame.timestamp))
      .slice()
      .sort((a, b) => a.timestamp - b.timestamp);

    if (ordered.length > 0) {
      const nextIndex = clampNumber(Math.round((percent / 100) * (ordered.length - 1)), 0, ordered.length - 1);
      const frame = ordered[nextIndex];
      const focusUs = frameCenterUs(frame);
      const currentWindowUs = clampNumber(stateRef.current.windowUs, MIN_ANALYZER_WINDOW_US, MAX_ANALYZER_WINDOW_US);
      stateRef.current.windowUs = currentWindowUs;
      stateRef.current.viewStartUs = focusUs - currentWindowUs * 0.5;
      stateRef.current.cursorTimeUs = focusUs;
      selectRef.current(frame);
      publishView({
        windowUs: currentWindowUs,
        cursorLabel: formatAnalyzerTime(focusUs, scaleRef.current.originUs),
        scrollPercent: percent,
      });
    } else {
      publishView({ scrollPercent: percent });
    }

    stateRef.current.followLatest = false;
  }, [publishView]);

  const focusFrame = useCallback((frame: CANFrame, windowUs = 1_200) => {
    const focusUs = frameCenterUs(frame);
    const nextWindowUs = clampNumber(windowUs, MIN_ANALYZER_WINDOW_US, MAX_ANALYZER_WINDOW_US);
    stateRef.current.windowUs = nextWindowUs;
    stateRef.current.viewStartUs = focusUs - nextWindowUs * 0.5;
    stateRef.current.cursorTimeUs = focusUs;
    stateRef.current.followLatest = false;
    selectRef.current(frame);
    publishView({
      windowUs: nextWindowUs,
      cursorLabel: formatAnalyzerTime(focusUs, scaleRef.current.originUs),
    });
  }, [publishView]);

  const centerFrameWithoutZoom = useCallback((frame: CANFrame) => {
    const focusUs = frameCenterUs(frame);
    const currentWindowUs = clampNumber(stateRef.current.windowUs, MIN_ANALYZER_WINDOW_US, MAX_ANALYZER_WINDOW_US);
    stateRef.current.windowUs = currentWindowUs;
    stateRef.current.viewStartUs = focusUs - currentWindowUs * 0.5;
    stateRef.current.cursorTimeUs = focusUs;
    stateRef.current.followLatest = false;
    selectRef.current(frame);
    publishView({
      windowUs: currentWindowUs,
      cursorLabel: formatAnalyzerTime(focusUs, scaleRef.current.originUs),
    });
  }, [publishView]);

  const stepFrame = useCallback((delta: number) => {
    const sourceFrames = stateRef.current.playing ? framesRef.current : frozenFrames.current;
    const ordered = sourceFrames
      .filter((frame) => Number.isFinite(frame.timestamp))
      .slice()
      .sort((a, b) => a.timestamp - b.timestamp);
    if (ordered.length === 0) return;

    const current = selectedRef.current;
    let currentIndex = current ? ordered.findIndex((frame) => sameAnalyzerFrame(frame, current)) : -1;
    if (currentIndex < 0) {
      const cursor = stateRef.current.cursorTimeUs || ordered[ordered.length - 1].timestamp * 1_000_000;
      currentIndex = ordered.findIndex((frame) => frameCenterUs(frame) >= cursor);
      if (currentIndex < 0) currentIndex = ordered.length - 1;
    }

    const nextIndex = clampNumber(currentIndex + delta, 0, ordered.length - 1);
    centerFrameWithoutZoom(ordered[nextIndex]);
  }, [centerFrameWithoutZoom]);

  const resetView = useCallback(() => {
    stateRef.current.windowUs = MAX_ANALYZER_WINDOW_US;
    stateRef.current.viewStartUs = 0;
    stateRef.current.cursorTimeUs = 0;
    stateRef.current.markerAUs = null;
    stateRef.current.markerBUs = null;
    stateRef.current.followLatest = true;
    publishView({ windowUs: stateRef.current.windowUs, cursorLabel: '+0.0 us', markerDelta: '' });
  }, [publishView]);

  const togglePlaying = useCallback(() => {
    if (stateRef.current.playing) {
      frozenFrames.current = framesRef.current;
      stateRef.current.playing = false;
    } else {
      stateRef.current.playing = true;
      stateRef.current.followLatest = true;
    }
    publishView({ playing: stateRef.current.playing });
  }, [publishView]);

  const setMarker = useCallback((marker: 'A' | 'B') => {
    const timeUs = stateRef.current.cursorTimeUs || scaleRef.current.viewStartUs + scaleRef.current.windowUs / 2;
    if (marker === 'A') stateRef.current.markerAUs = timeUs;
    if (marker === 'B') stateRef.current.markerBUs = timeUs;
    const { originUs } = scaleRef.current;
    const delta = stateRef.current.markerAUs !== null && stateRef.current.markerBUs !== null
      ? formatTime(Math.abs(stateRef.current.markerBUs - stateRef.current.markerAUs))
      : '';
    publishView({ cursorLabel: formatAnalyzerTime(timeUs, originUs), markerDelta: delta });
  }, [publishView]);

  const clearMarkers = useCallback(() => {
    stateRef.current.markerAUs = null;
    stateRef.current.markerBUs = null;
    publishView({ markerDelta: '' });
  }, [publishView]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.target instanceof HTMLInputElement) return;
      if (event.code === 'Space') {
        event.preventDefault();
        togglePlaying();
      }
      if (event.key === '+' || event.key === '=') zoomAt(1.1);
      if (event.key === '-' || event.key === '_') zoomAt(1 / 1.1);
      if (event.key === 'ArrowRight') stepFrame(1);
      if (event.key === 'ArrowLeft') stepFrame(-1);
      if (event.key.toLowerCase() === 'r') resetView();
      if (event.key.toLowerCase() === 'a') setMarker('A');
      if (event.key.toLowerCase() === 'b') setMarker('B');
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [resetView, setMarker, stepFrame, togglePlaying, zoomAt]);

  useEffect(() => {
    framesRef.current = frames;
    if (stateRef.current.playing) frozenFrames.current = frames;
  }, [frames]);

  useEffect(() => {
    selectedRef.current = selected;
    if (selected) {
      const selectedUs = frameCenterUs(selected);
      stateRef.current.cursorTimeUs = selectedUs;
      if (!stateRef.current.playing) {
        stateRef.current.viewStartUs = selectedUs - stateRef.current.windowUs * 0.5;
        stateRef.current.followLatest = false;
      }
    }
  }, [selected]);

  useEffect(() => {
    selectRef.current = onSelectFrame;
  }, [onSelectFrame]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const shell = shellRef.current;
    if (!canvas || !shell) return undefined;

    const resize = () => {
      const rect = shell.getBoundingClientRect();
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.max(1, Math.floor(rect.width * ratio));
      canvas.height = Math.max(1, Math.floor(rect.height * ratio));
      canvas.style.width = `${rect.width}px`;
      canvas.style.height = `${rect.height}px`;
    };

    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(shell);
    const onNativeWheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.metaKey || event.shiftKey) {
        event.preventDefault();
        event.stopPropagation();
        if (event.shiftKey) {
          panBy(event.deltaY > 0 ? 1 : -1);
        } else {
          zoomAt(event.deltaY < 0 ? 1.025 : 1 / 1.025, event.clientX);
        }
      }
    };
    shell.addEventListener('wheel', onNativeWheel, { passive: false });
    window.addEventListener('resize', resize);
    return () => {
      observer.disconnect();
      shell.removeEventListener('wheel', onNativeWheel);
      window.removeEventListener('resize', resize);
    };
  }, [panBy, zoomAt]);

  useEffect(() => {
    let animationId = 0;
    let lastPublish = 0;

    const render = (now: number) => {
      const canvas = canvasRef.current;
      const ctx = canvas?.getContext('2d');
      if (!canvas || !ctx) {
        animationId = window.requestAnimationFrame(render);
        return;
      }

      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      const width = canvas.width / ratio;
      const height = canvas.height / ratio;
      ctx.save();
      ctx.scale(ratio, ratio);
      ctx.clearRect(0, 0, width, height);
      ctx.fillStyle = SEGULA.surfaceDark;
      ctx.fillRect(0, 0, width, height);

      const labelWidth = Math.min(210, Math.max(150, width * 0.12));
      const plotWidth = Math.max(1, width - labelWidth - 20);
      const rulerHeight = 66;
      const gap = 28;
      const laneHeight = Math.max(210, (height - rulerHeight - gap - 30) / 2);
      const lanes: Array<{ key: AnalyzerLane; label: string; name: string; color: string; top: number }> = [
        { key: 'stmToRpi', label: 'CH0', name: 'STM32 -> RPi', color: SEGULA.warning, top: rulerHeight + 12 },
        { key: 'rpiToStm', label: 'CH1', name: 'RPi -> STM32', color: SEGULA.primarySoft, top: rulerHeight + 12 + laneHeight + gap },
      ];
      const sourceFrames = stateRef.current.playing ? framesRef.current : frozenFrames.current;
      const ordered = sourceFrames
        .filter((frame) => Number.isFinite(frame.timestamp))
        .slice()
        .sort((a, b) => a.timestamp - b.timestamp);
      const originUs = ordered.length ? ordered[0].timestamp * 1_000_000 : Date.now() * 1000;
      const latestUs = ordered.length ? ordered[ordered.length - 1].timestamp * 1_000_000 : originUs;
      const windowUs = clampNumber(stateRef.current.windowUs, MIN_ANALYZER_WINDOW_US, MAX_ANALYZER_WINDOW_US);
      stateRef.current.windowUs = windowUs;
      const captureStartUs = originUs;
      const captureEndUs = Math.max(latestUs + 900, originUs + 1);
      const captureSpanUs = Math.max(1, captureEndUs - captureStartUs);
      if (stateRef.current.followLatest || stateRef.current.viewStartUs === 0) {
        stateRef.current.viewStartUs = captureSpanUs <= windowUs ? captureStartUs : latestUs - windowUs * 0.96;
      }
      const edgePaddingUs = stateRef.current.followLatest ? 0 : windowUs * 0.5;
      const minStartUs = captureStartUs - edgePaddingUs;
      const maxStartUs = Math.max(minStartUs, captureEndUs - windowUs + edgePaddingUs);
      stateRef.current.viewStartUs = clampNumber(stateRef.current.viewStartUs, minStartUs, maxStartUs);
      const viewStartUs = stateRef.current.viewStartUs;
      const viewEndUs = viewStartUs + windowUs;
      const layouts = ordered
        .map((frame) => {
          const decoded = buildAnalyzerFrame(frame);
          const bits = decoded.bits;
          const bitOffsetsUs = frameBitOffsetsUs(frame, bits.length);
          const startUs = frame.timestamp * 1_000_000;
          const endUs = startUs + (bitOffsetsUs[bitOffsetsUs.length - 1] ?? 0);
          return { frame, bits, bitOffsetsUs, fields: decoded.fields, lane: frameLane(frame), startUs, endUs };
        })
        .filter((layout) => layout.endUs >= viewStartUs && layout.startUs <= viewEndUs)
        .slice(-1000);
      const x = (timeUs: number) => labelWidth + ((timeUs - viewStartUs) / windowUs) * plotWidth;
      scaleRef.current = { labelWidth, plotWidth, windowUs, viewStartUs, originUs, captureStartUs, captureEndUs };

      ctx.strokeStyle = SEGULA.border;
      ctx.lineWidth = 1;
      const ticks = Math.max(5, Math.floor(plotWidth / 210));
      for (let i = 0; i <= ticks; i += 1) {
        const tick = viewStartUs + (windowUs / ticks) * i;
        const tickX = x(tick);
        ctx.beginPath();
        ctx.setLineDash([4, 7]);
        ctx.moveTo(tickX, 18);
        ctx.lineTo(tickX, height - 16);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = SEGULA.text;
        ctx.font = '700 13px "JetBrains Mono", monospace';
        ctx.fillText(formatAnalyzerTime(tick, originUs), tickX + 6, 28);
      }

      ctx.fillStyle = SEGULA.surface;
      ctx.fillRect(0, rulerHeight - 8, labelWidth - 8, height - rulerHeight + 8);
      lanes.forEach((lane) => {
        const highY = lane.top + 54;
        const lowY = lane.top + laneHeight - 54;
        ctx.fillStyle = lane.color;
        ctx.fillRect(0, lane.top, 7, laneHeight);
        ctx.fillStyle = SEGULA.surface;
        ctx.fillRect(9, lane.top, labelWidth - 18, laneHeight);
        ctx.strokeStyle = SEGULA.border;
        ctx.lineWidth = 1;
        ctx.strokeRect(9, lane.top, labelWidth - 18, laneHeight);
        ctx.beginPath();
        ctx.moveTo(0, lane.top);
        ctx.lineTo(width, lane.top);
        ctx.stroke();
        ctx.strokeStyle = SEGULA.border;
        ctx.setLineDash([5, 8]);
        ctx.beginPath();
        ctx.moveTo(labelWidth, highY);
        ctx.lineTo(width - 12, highY);
        ctx.moveTo(labelWidth, lowY);
        ctx.lineTo(width - 12, lowY);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = SEGULA.text;
        ctx.font = '800 16px "JetBrains Mono", monospace';
        ctx.fillText(lane.label, 22, lane.top + 33);
        ctx.fillStyle = SEGULA.muted;
        ctx.font = '12px "JetBrains Mono", monospace';
        ctx.fillText(lane.name, 22, lane.top + 55);
        ctx.fillStyle = lane.color;
        ctx.beginPath();
        ctx.arc(28, lane.top + 84, 5, 0, Math.PI * 2);
        ctx.fill();
        ctx.font = '800 12px "JetBrains Mono", monospace';
        ctx.fillText('CAN-FD', 42, lane.top + 88);
        ctx.fillStyle = SEGULA.muted;
        ctx.font = '800 13px "JetBrains Mono", monospace';
        ctx.fillText('1', labelWidth - 52, highY + 4);
        ctx.fillText('H', labelWidth - 34, highY + 4);
        ctx.fillText('0', labelWidth - 52, lowY + 4);
        ctx.fillText('L', labelWidth - 34, lowY + 4);
      });

      if (layouts.length === 0) {
        ctx.fillStyle = SEGULA.steel;
        ctx.font = '700 18px "JetBrains Mono", monospace';
        ctx.fillText('Waiting for live CAN frames...', labelWidth + 34, rulerHeight + 82);
        ctx.restore();
        animationId = window.requestAnimationFrame(render);
        return;
      }

      const hits: AnalyzerHit[] = [];
      const selectedFrame = selectedRef.current;
      layouts.forEach((layout) => {
        const laneMeta = lanes.find((lane) => lane.key === layout.lane)!;
        const highY = laneMeta.top + 54;
        const lowY = laneMeta.top + laneHeight - 54;
        const isSelected = sameAnalyzerFrame(selectedFrame, layout.frame);
        const startX = x(layout.startUs);
        const endX = x(layout.endUs);
        const markerX = clampNumber(startX, labelWidth, width - 16);
        const hitPad = windowUs > 1_000_000 ? 11 : windowUs > 20_000 ? 8 : 5;
        hits.push({
          frame: layout.frame,
          lane: layout.lane,
          startUs: layout.startUs,
          endUs: layout.endUs,
          startX: Math.max(labelWidth, Math.min(startX, endX, markerX) - hitPad),
          endX: Math.min(width - 16, Math.max(startX, endX, markerX) + hitPad),
          topY: laneMeta.top,
          bottomY: laneMeta.top + laneHeight,
        });

        if (windowUs > 10_000 || endX - startX < 18) {
          ctx.strokeStyle = laneMeta.color;
          ctx.lineWidth = isSelected ? 1.6 : 1;
          ctx.beginPath();
          ctx.moveTo(markerX, laneMeta.top + 8);
          ctx.lineTo(markerX, laneMeta.top + laneHeight - 8);
          ctx.stroke();
          ctx.fillStyle = isSelected ? SEGULA.primarySoft : laneMeta.color;
          ctx.fillRect(markerX - 1, laneMeta.top + 8, 2, 18);
        }

        if (isSelected) {
          ctx.fillStyle = 'rgba(127, 180, 206, 0.12)';
          ctx.fillRect(startX, laneMeta.top + 6, Math.max(4, endX - startX), laneHeight - 12);
          ctx.strokeStyle = SEGULA.primarySoft;
          ctx.lineWidth = 2;
          ctx.setLineDash([6, 5]);
          ctx.strokeRect(startX, laneMeta.top + 6, Math.max(4, endX - startX), laneHeight - 12);
          ctx.setLineDash([]);
        }

        layout.fields.forEach((field) => {
          const sx = x(layout.startUs + (layout.bitOffsetsUs[field.from] ?? 0));
          const ex = x(layout.startUs + (layout.bitOffsetsUs[field.to] ?? 0));
          const visibleWidth = ex - sx;
          if (visibleWidth < 1.5) {
            ctx.strokeStyle = field.color;
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(sx, laneMeta.top + 8);
            ctx.lineTo(sx, laneMeta.top + 40);
            ctx.stroke();
            return;
          }
          ctx.fillStyle = field.color;
          ctx.globalAlpha = isSelected ? 1 : 0.9;
          ctx.fillRect(sx, laneMeta.top + 10, Math.max(2, visibleWidth), 29);
          ctx.globalAlpha = 1;
          ctx.strokeStyle = SEGULA.surfaceDark;
          ctx.lineWidth = 1;
          ctx.strokeRect(sx, laneMeta.top + 10, Math.max(2, visibleWidth), 29);
          if (visibleWidth > 22) {
            ctx.save();
            ctx.beginPath();
            ctx.rect(sx + 3, laneMeta.top + 10, Math.max(2, visibleWidth - 6), 29);
            ctx.clip();
            ctx.fillStyle = SEGULA.surfaceDark;
            ctx.font = '900 12px "JetBrains Mono", monospace';
            const shortLabel = field.label.startsWith('ID ') || field.label.startsWith('DLC ') || field.label.startsWith('DATA ') || field.label.startsWith('CRC ')
              ? field.label
              : field.label.split(' ')[0];
            ctx.fillText(visibleWidth > 64 ? field.label : shortLabel, sx + 7, laneMeta.top + 29);
            ctx.restore();
          }
          if (isSelected && windowUs <= 1_000) {
            ctx.strokeStyle = field.color;
            ctx.setLineDash([3, 5]);
            ctx.beginPath();
            ctx.moveTo(sx, laneMeta.top + 40);
            ctx.lineTo(sx, laneMeta.top + laneHeight - 10);
            ctx.moveTo(ex, laneMeta.top + 40);
            ctx.lineTo(ex, laneMeta.top + laneHeight - 10);
            ctx.stroke();
            ctx.setLineDash([]);
          }
        });

        ctx.strokeStyle = laneMeta.color;
        ctx.lineWidth = windowUs > 50_000 ? (isSelected ? 1.6 : 1) : (isSelected ? 2 : 1.2);
        ctx.beginPath();
        let currentY = highY;
        layout.bits.split('').forEach((bit, bitIndex) => {
          const bitY = bit === '1' ? highY : lowY;
          const bitStart = x(layout.startUs + (layout.bitOffsetsUs[bitIndex] ?? 0));
          const bitEnd = x(layout.startUs + (layout.bitOffsetsUs[bitIndex + 1] ?? 0));
          if (bitIndex === 0) {
            ctx.moveTo(bitStart, bitY);
          } else if (bitY !== currentY) {
            ctx.lineTo(bitStart, currentY);
            ctx.lineTo(bitStart, bitY);
          } else {
            ctx.lineTo(bitStart, bitY);
          }
          ctx.lineTo(bitEnd, bitY);
          currentY = bitY;
        });
        ctx.stroke();

        if (windowUs <= 2_000 && (isSelected || endX - startX > 120)) {
          ctx.fillStyle = SEGULA.muted;
          ctx.font = '800 11px "JetBrains Mono", monospace';
          layout.bits.split('').forEach((bit, bitIndex) => {
            const bitStart = x(layout.startUs + (layout.bitOffsetsUs[bitIndex] ?? 0));
            const bitEnd = x(layout.startUs + (layout.bitOffsetsUs[bitIndex + 1] ?? 0));
            if (bitEnd < labelWidth || bitStart > width - 16) return;
            if (bitEnd - bitStart > 5.5) {
              const bitY = bit === '1' ? highY : lowY;
              ctx.fillText(bit, bitStart + (bitEnd - bitStart) / 2 - 3, bitY + (bit === '1' ? -10 : 20));
            }
          });
        }

        if (isSelected) {
          const bracketY = Math.min(height - 42, laneMeta.top + laneHeight + 18);
          ctx.strokeStyle = SEGULA.text;
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(startX, bracketY);
          ctx.lineTo(endX, bracketY);
          ctx.moveTo(startX, bracketY - 12);
          ctx.lineTo(startX, bracketY + 12);
          ctx.moveTo(endX, bracketY - 12);
          ctx.lineTo(endX, bracketY + 12);
          ctx.stroke();
          ctx.fillStyle = SEGULA.text;
          ctx.font = '900 15px "JetBrains Mono", monospace';
          ctx.fillText(`${formatTime(layout.endUs - layout.startUs)}`, Math.max(labelWidth + 8, (startX + endX) / 2 - 42), bracketY - 16);
        }
      });
      hitRef.current = hits;

      const cursorTimeUs = stateRef.current.cursorTimeUs || viewStartUs + windowUs * 0.5;
      const cursorX = x(clampNumber(cursorTimeUs, viewStartUs, viewEndUs));
      ctx.strokeStyle = SEGULA.primarySoft;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(cursorX, 18);
      ctx.lineTo(cursorX, height - 18);
      ctx.stroke();
      ctx.fillStyle = SEGULA.primarySoft;
      ctx.font = '800 12px "JetBrains Mono", monospace';
      ctx.fillText(formatAnalyzerTime(cursorTimeUs, originUs), cursorX + 6, height - 16);

      const drawMarker = (timeUs: number, label: string, color: string) => {
        if (timeUs < viewStartUs || timeUs > viewEndUs) return;
        const markerX = x(timeUs);
        ctx.strokeStyle = color;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(markerX, 18);
        ctx.lineTo(markerX, height - 18);
        ctx.stroke();
        ctx.fillStyle = color;
        ctx.fillRect(markerX - 12, 38, 24, 22);
        ctx.fillStyle = SEGULA.surfaceDark;
        ctx.font = '900 12px "JetBrains Mono", monospace';
        ctx.fillText(label, markerX - 4, 53);
      };
      if (stateRef.current.markerAUs !== null) drawMarker(stateRef.current.markerAUs, 'A', SEGULA.danger);
      if (stateRef.current.markerBUs !== null) drawMarker(stateRef.current.markerBUs, 'B', SEGULA.danger);
      if (stateRef.current.markerAUs !== null && stateRef.current.markerBUs !== null) {
        const left = Math.min(stateRef.current.markerAUs, stateRef.current.markerBUs);
        const right = Math.max(stateRef.current.markerAUs, stateRef.current.markerBUs);
        const leftX = x(clampNumber(left, viewStartUs, viewEndUs));
        const rightX = x(clampNumber(right, viewStartUs, viewEndUs));
        ctx.fillStyle = 'rgba(215, 38, 56, 0.14)';
        ctx.fillRect(leftX, 56, Math.max(1, rightX - leftX), height - 92);
        ctx.strokeStyle = SEGULA.danger;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(leftX, 74);
        ctx.lineTo(rightX, 74);
        ctx.stroke();
        ctx.fillStyle = SEGULA.text;
        ctx.font = '900 15px "JetBrains Mono", monospace';
        ctx.fillText(`Delta ${formatTime(right - left)}`, Math.max(labelWidth + 12, (leftX + rightX) / 2 - 72), 70);
        ctx.fillStyle = 'rgba(6, 20, 28, 0.94)';
        ctx.fillRect(width - 310, 82, 286, 122);
        ctx.strokeStyle = SEGULA.border;
        ctx.strokeRect(width - 310, 82, 286, 122);
        ctx.fillStyle = SEGULA.text;
        ctx.font = '900 16px "JetBrains Mono", monospace';
        ctx.fillText('Timing Markers', width - 292, 112);
        ctx.fillStyle = SEGULA.muted;
        ctx.font = '700 13px "JetBrains Mono", monospace';
        ctx.fillText(`A ${formatAnalyzerTime(stateRef.current.markerAUs, originUs)}`, width - 292, 142);
        ctx.fillText(`B ${formatAnalyzerTime(stateRef.current.markerBUs, originUs)}`, width - 292, 166);
        ctx.fillText(`Delta ${formatTime(Math.abs(stateRef.current.markerBUs - stateRef.current.markerAUs))}`, width - 292, 190);
      }

      ctx.restore();
      if (now - lastPublish > 250) {
        lastPublish = now;
        const markerDelta = stateRef.current.markerAUs !== null && stateRef.current.markerBUs !== null
          ? formatTime(Math.abs(stateRef.current.markerBUs - stateRef.current.markerAUs))
          : '';
        const cursorLabel = formatAnalyzerTime(cursorTimeUs, originUs);
        const scrollPercent = maxStartUs <= minStartUs
          ? 0
          : ((viewStartUs - minStartUs) / (maxStartUs - minStartUs)) * 100;
        setView((current) => (
          current.playing === stateRef.current.playing
          && Math.abs(current.windowUs - windowUs) < 0.5
          && current.visibleCount === layouts.length
          && current.cursorLabel === cursorLabel
          && current.markerDelta === markerDelta
          && Math.abs(current.scrollPercent - scrollPercent) < 0.5
            ? current
            : {
              playing: stateRef.current.playing,
              windowUs,
              cursorLabel,
              markerDelta,
              visibleCount: layouts.length,
              scrollPercent,
            }
        ));
      }

      animationId = window.requestAnimationFrame(render);
    };

    animationId = window.requestAnimationFrame(render);
    return () => window.cancelAnimationFrame(animationId);
  }, []);

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-segula-line px-4 py-3">
        <div>
          <h2 className="text-sm font-bold uppercase tracking-[0.14em] text-segula-white">CAN Bus Logic Analyzer</h2>
          <p className="font-mono text-xs text-segula-steel">Cursor {view.cursorLabel} / window {formatTime(view.windowUs)}</p>
        </div>
        <div className="flex items-center gap-2">
          <button className="rounded border border-segula-line bg-segula-graphite px-3 py-1.5 text-sm transition hover:border-segula-blueLight" onClick={togglePlaying}>
            {view.playing ? 'Pause' : 'Play'}
          </button>
          <button className="rounded border border-segula-line bg-segula-graphite px-3 py-1.5 text-sm transition hover:border-segula-blueLight" onClick={() => zoomAt(1 / 1.18)}>-</button>
          <span className="w-24 text-center font-mono text-xs text-segula-muted">{formatTime(view.windowUs)}</span>
          <button className="rounded border border-segula-line bg-segula-graphite px-3 py-1.5 text-sm transition hover:border-segula-blueLight" onClick={() => zoomAt(1.18)}>+</button>
          <button className="rounded border border-segula-line bg-segula-graphite px-3 py-1.5 text-sm transition hover:border-segula-blueLight" onClick={() => stepFrame(-1)}>Older</button>
          <button className="rounded border border-segula-line bg-segula-graphite px-3 py-1.5 text-sm transition hover:border-segula-blueLight" onClick={() => stepFrame(1)}>Newer</button>
          <button className="rounded border border-segula-red/70 bg-segula-red/20 px-3 py-1.5 text-sm transition hover:border-segula-red" onClick={() => setMarker('A')}>A</button>
          <button className="rounded border border-segula-red/70 bg-segula-red/20 px-3 py-1.5 text-sm transition hover:border-segula-red" onClick={() => setMarker('B')}>B</button>
          <button className="rounded border border-segula-line bg-segula-graphite px-3 py-1.5 text-sm transition hover:border-segula-blueLight" onClick={clearMarkers}>Clear</button>
          <button className="rounded border border-segula-line bg-segula-graphite px-3 py-1.5 text-sm transition hover:border-segula-blueLight" onClick={resetView}>Reset</button>
        </div>
      </div>

      <div
        ref={shellRef}
        className="logic-analyzer-touch logic-grid h-[calc(100vh-275px)] min-h-[690px] overflow-hidden border-t border-segula-line bg-segula-navyDark"
        onWheel={(event) => {
          if (event.shiftKey) {
            event.preventDefault();
            panBy(event.deltaY > 0 ? 1 : -1);
            return;
          }
          if (event.ctrlKey || event.metaKey) {
            event.preventDefault();
            zoomAt(event.deltaY < 0 ? 1.025 : 1 / 1.025, event.clientX);
          }
        }}
        onTouchStart={(event) => {
          if (event.touches.length === 2) {
            lastPinchDist.current = Math.hypot(
              event.touches[0].clientX - event.touches[1].clientX,
              event.touches[0].clientY - event.touches[1].clientY,
            );
          }
        }}
        onTouchMove={(event) => {
          if (event.touches.length === 2 && lastPinchDist.current !== null) {
            event.preventDefault();
            const dist = Math.hypot(
              event.touches[0].clientX - event.touches[1].clientX,
              event.touches[0].clientY - event.touches[1].clientY,
            );
            const rawFactor = dist / lastPinchDist.current;
            const factor = clampNumber(1 + (rawFactor - 1) * 0.08, 0.97, 1.03);
            lastPinchDist.current = dist;
            zoomAt(factor, (event.touches[0].clientX + event.touches[1].clientX) / 2);
          }
        }}
        onTouchEnd={() => {
          lastPinchDist.current = null;
        }}
      >
        <canvas
          ref={canvasRef}
          className="h-full w-full cursor-crosshair select-none"
          role="img"
        aria-label="CAN frame logic analyzer"
        onClick={(event) => {
          const rect = event.currentTarget.getBoundingClientRect();
            const pointX = event.clientX - rect.left;
            const pointY = event.clientY - rect.top;
            const { labelWidth, plotWidth, windowUs, viewStartUs, originUs } = scaleRef.current;
            stateRef.current.cursorTimeUs = clampNumber(viewStartUs + ((pointX - labelWidth) / plotWidth) * windowUs, viewStartUs, viewStartUs + windowUs);
            publishView({ cursorLabel: formatAnalyzerTime(stateRef.current.cursorTimeUs, originUs) });
            const laneHits = hitRef.current.filter((item) => pointY >= item.topY && pointY <= item.bottomY);
            const hit = laneHits.find((item) => pointX >= item.startX && pointX <= item.endX);
            const nearest = hit || laneHits.reduce<AnalyzerHit | undefined>((closest, item) => {
              const mid = (item.startX + item.endX) / 2;
              const closestMid = closest ? (closest.startX + closest.endX) / 2 : Number.POSITIVE_INFINITY;
              return Math.abs(mid - pointX) < Math.abs(closestMid - pointX) ? item : closest;
            }, undefined);
            if (nearest && pointY > 50) {
              const nearestMid = (nearest.startX + nearest.endX) / 2;
              if (hit || Math.abs(nearestMid - pointX) < 22) focusFrame(nearest.frame);
            }
        }}
        />
      </div>
      <div className="border-t border-segula-line px-4 py-2">
        <input
          aria-label="Logic analyzer horizontal position"
          className="w-full accent-segula-blueLight"
          min={0}
          max={100}
          step={0.1}
          type="range"
          value={view.scrollPercent}
          onChange={(event) => seekPercent(Number(event.target.value))}
        />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-segula-line px-4 py-2 font-mono text-xs text-segula-steel">
        <span>Pinch zooms around the pointer. Shift-wheel or arrows pan. A/B place timing markers. Space freezes the capture.</span>
        <span>Visible {formatTime(view.windowUs)} / frames {view.visibleCount}{view.markerDelta ? ` / Delta ${view.markerDelta}` : ''}</span>
      </div>
    </>
  );
});

const MetricCard: React.FC<{ label: string; value: string; detail: string; state: Severity }> = React.memo(({
  label,
  value,
  detail,
  state,
}) => {
  const palette = {
    normal: 'border-l-segula-green text-segula-green',
    warning: 'border-l-segula-amber text-segula-amber',
    critical: 'border-l-segula-red text-segula-red',
    fault: 'border-l-segula-fault text-segula-fault',
  }[state];
  return (
    <article className={`rounded-md border border-segula-line border-l-4 bg-segula-navyPanel/92 p-4 shadow-panel ${palette}`} title={detail}>
      <div className="flex items-center justify-between">
        <span className="text-xs font-semibold uppercase tracking-[0.12em] text-segula-steel">{label}</span>
        <span className="h-2.5 w-2.5 rounded-full bg-current" />
      </div>
      <div className="mt-3 min-h-9 font-mono text-2xl font-black text-segula-white">{value}</div>
      <div className="mt-2 text-xs text-segula-steel">{detail}</div>
    </article>
  );
});

const TemperatureMetricCard: React.FC = React.memo(() => {
  const telemetry = useBMSStore((state) => state.currentTelemetry);
  const warning = useBMSStore((state) => state.warningThreshold);
  const critical = useBMSStore((state) => state.criticalThreshold);
  const signals = getTelemetrySignals(telemetry, warning, critical);
  return <MetricCard label="Temperature" value={`${signals.temperature.toFixed(1)}\u00b0C`} state={signals.severity} detail={`Warn ${warning}\u00b0C / Critical ${critical}\u00b0C`} />;
});

const HealthMetricCard: React.FC = React.memo(() => {
  const telemetry = useBMSStore((state) => state.currentTelemetry);
  const warning = useBMSStore((state) => state.warningThreshold);
  const critical = useBMSStore((state) => state.criticalThreshold);
  const signals = getTelemetrySignals(telemetry, warning, critical);
  return <MetricCard label="Health Status" value={signals.healthStatus} state={signals.severity} detail="Normal / Warning / Critical / Fault" />;
});

const TempRateMetricCard: React.FC = React.memo(() => {
  const tempRate = useBMSStore((state) => state.currentTelemetry?.temp_rate ?? 0);
  return (
    <MetricCard
      label="Temp Rate"
      value={`${tempRate.toFixed(1)}\u00b0C/min`}
      state={Math.abs(tempRate) > 0.28 ? 'warning' : 'normal'}
      detail={tempRate >= 0 ? 'Rising trend' : 'Cooling trend'}
    />
  );
});

const CellDeltaMetricCard: React.FC = React.memo(() => {
  const cellDelta = useBMSStore((state) => state.currentTelemetry?.cell_delta ?? 0);
  return <MetricCard label="Cell Delta" value={`${Number(cellDelta).toFixed(1)}\u00b0C`} state={cellDelta > 8 ? 'warning' : 'normal'} detail="Max cell temperature difference" />;
});

const SensorMetricCard: React.FC = React.memo(() => {
  const sensorStatus = normalizeSensorStatus(useBMSStore((state) => state.currentTelemetry?.sensor_status));
  return <MetricCard label="Sensor Status" value={sensorStatus} state={sensorStatus === 'OK' ? 'normal' : 'warning'} detail="ADC path active" />;
});

const TxMetricCard: React.FC = React.memo(() => {
  const txEnabled = useBMSStore((state) => state.txEnabled);
  return <MetricCard label="TX Status" value={txEnabled ? 'Enabled' : 'Disabled'} state={txEnabled ? 'normal' : 'warning'} detail="CAN-FD publisher" />;
});

const FrameTimeline: React.FC<{ frames: CANFrame[]; selected?: CANFrame; onSelect: (frame: CANFrame) => void }> = React.memo(({ frames, selected, onSelect }) => {
  const timelineFrames = useMemo(() => frames.slice().sort((a, b) => a.timestamp - b.timestamp), [frames]);
  const first = timelineFrames[0]?.timestamp ?? 0;
  const last = timelineFrames[timelineFrames.length - 1]?.timestamp ?? first;
  return (
    <div className="border-t border-segula-line px-4 py-3">
      <div className="mb-2 flex items-center justify-between text-xs uppercase tracking-[0.12em] text-segula-steel">
        <span>Frame Timeline</span>
        <span>Oldest to newest / span {timelineFrames.length > 1 ? `${((last - first) * 1000).toFixed(1)} ms` : '0.0 ms'}</span>
      </div>
      <div className="flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.12em] text-segula-steel">
        <span>Old</span>
        <div className="relative h-14 flex-1 overflow-x-auto rounded bg-segula-graphite/80 p-2">
          <div className="flex h-full min-w-full items-end gap-1">
            {timelineFrames.map((frame, index) => (
              <button
                key={`${frame.timestamp}-${index}`}
                title={`${formatHex(frame.can_id)} @ ${new Date(frame.timestamp * 1000).toLocaleTimeString()}`}
                onClick={() => onSelect(frame)}
                className="h-full min-w-[8px] rounded-sm transition hover:scale-y-110"
                style={{ backgroundColor: frameColor(frame.can_id), opacity: sameAnalyzerFrame(selected, frame) ? 1 : 0.62 }}
              />
            ))}
          </div>
        </div>
        <span>New</span>
      </div>
    </div>
  );
});

const DecodedFrames: React.FC<{
  frames: CANFrame[];
  selected?: CANFrame;
  onSelect: (frame: CANFrame) => void;
  warning: number;
  critical: number;
}> = React.memo(({ frames, selected, onSelect, warning, critical }) => (
  <section className="rounded-md border border-segula-line bg-segula-navyPanel/92 shadow-panel">
    <div className="border-b border-segula-line px-4 py-3">
      <h2 className="text-sm font-bold uppercase tracking-[0.14em]">Decoded Frames</h2>
    </div>
    <div className="max-h-[500px] overflow-auto">
      <table className="w-full min-w-[720px] text-left text-xs">
        <thead className="sticky top-0 bg-segula-navyDark text-[11px] uppercase tracking-[0.12em] text-segula-steel">
          <tr>
            <th className="px-3 py-2">Timestamp</th>
            <th className="px-3 py-2">Frame ID</th>
            <th className="px-3 py-2">DLC</th>
            <th className="px-3 py-2">Payload</th>
            <th className="px-3 py-2">Decoded Data</th>
            <th className="px-3 py-2">Status</th>
          </tr>
        </thead>
        <tbody className="font-mono">
          {frames.map((frame, index) => {
            const signals = getFrameSignals(frame, warning, critical);
            const statusText = signals.severity === 'fault'
              ? 'FAULT'
              : signals.severity === 'critical'
              ? 'CRITICAL'
              : signals.severity === 'warning'
              ? 'WARNING'
              : signals.healthStatus.toUpperCase();
            return (
              <tr
                key={`${frame.timestamp}-${frame.can_id}-${index}`}
                onClick={() => onSelect(frame)}
                className={`cursor-pointer border-t border-[#173342] hover:bg-segula-blue/15 ${
                  sameAnalyzerFrame(selected, frame) ? 'bg-segula-blueLight/15' : ''
                }`}
              >
                <td className="px-3 py-2 text-segula-steel">{new Date(frame.timestamp * 1000).toLocaleTimeString()}</td>
                <td className="px-3 py-2" style={{ color: frameColor(frame.can_id) }}>{formatHex(frame.can_id)}</td>
                <td className="px-3 py-2 text-segula-muted">{frame.dlc}</td>
                <td className="px-3 py-2 text-segula-muted">{frame.data}</td>
                <td className="px-3 py-2 text-segula-steel">{signals.temperature.toFixed(1)}C / delta {signals.cellDelta.toFixed(1)}C / rate {signals.tempRate.toFixed(1)}C/min</td>
                <td className={`px-3 py-2 ${signals.severity === 'fault' ? 'text-segula-fault' : signals.severity === 'critical' ? 'text-segula-red' : signals.severity === 'warning' ? 'text-segula-amber' : 'text-segula-green'}`}>
                  {statusText}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  </section>
));

const FrameDetails: React.FC<{ frame?: CANFrame; latency: string; warning: number; critical: number }> = React.memo(({ frame, latency, warning, critical }) => {
  if (!frame) return null;
  const signals = getFrameSignals(frame, warning, critical);
  const analyzerFrame = buildAnalyzerFrame(frame);
  const bytes = payloadBytes(frame.data);
  const brs = String(frame.decoded_signals?.brs ?? frame.decoded_signals?.BRS ?? '1') === '0' ? '0' : '1';
  const esi = String(frame.decoded_signals?.esi ?? frame.decoded_signals?.ESI ?? '0') === '1' ? '1' : '0';
  const crcWidth = frame.is_fd ? (bytes.length > 16 ? 21 : 17) : 15;
  return (
    <section className="rounded-md border border-segula-line bg-segula-navyPanel/92 p-4 shadow-panel">
      <div className="mb-3 flex items-center justify-between">
        <h2 className="text-sm font-bold uppercase tracking-[0.14em]">Frame Details</h2>
        <span className="font-mono text-xs text-segula-blueLight">{formatHex(frame.can_id)}</span>
      </div>
      <div className="grid grid-cols-2 gap-2 font-mono text-xs lg:grid-cols-5 xl:grid-cols-2">
        {[
          ['Temperature', `${signals.temperature.toFixed(1)} C`],
          ['Health', signals.healthStatus],
          ['Temp Rate', `${signals.tempRate.toFixed(1)} C/min`],
          ['Cell Delta', `${signals.cellDelta.toFixed(1)} C`],
          ['Sensor', signals.sensorStatus],
          ['Frame Type', frame.is_fd ? `CAN-FD FDF=1 BRS=${brs} ESI=${esi}` : 'Classical CAN'],
          ['CRC', frame.is_fd ? `CRC${crcWidth}` : (signals.crc ?? 'OK')],
          ['Frame Bits', `${analyzerFrame.bits.length} bits`],
          ['Frame Time', formatTime(frameDurationUs(frame))],
          ['Latency', latency],
          ['Reception', new Date(frame.timestamp * 1000).toLocaleTimeString()],
        ].map(([label, value]) => (
          <div key={label} className="rounded border border-segula-line bg-segula-graphite/70 p-2">
            <div className="text-[10px] uppercase tracking-[0.12em] text-segula-steel">{label}</div>
            <div className="mt-1 text-segula-white">{value}</div>
          </div>
        ))}
      </div>
      <div className="mt-3 rounded border border-segula-line bg-segula-graphite/70 p-3">
        <div className="mb-2 text-[10px] uppercase tracking-[0.12em] text-segula-steel">Protocol Map</div>
        <div className="grid gap-1 font-mono text-[11px] text-segula-muted sm:grid-cols-2">
          {analyzerFrame.fields.map((field) => (
            <div key={`${field.label}-${field.from}`} className="flex items-center justify-between gap-2">
              <span className="truncate" style={{ color: field.color }}>{field.label}</span>
              <span className="text-segula-steel">b{field.from}-{field.to - 1} / {field.to - field.from}b</span>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
});

const CommandPanel: React.FC<{
  txEnabled: boolean;
  setTxEnabled: (enabled: boolean) => void;
  runCommand: (label: string, detail: string, handler: () => Promise<unknown>, optimistic?: () => void) => void;
  draftWarning: string;
  draftCritical: string;
  setDraftWarning: (value: string) => void;
  setDraftCritical: (value: string) => void;
  applyThresholds: () => void;
  commandValid: boolean;
  activeWarning: number;
  activeCritical: number;
}> = ({
  txEnabled,
  setTxEnabled,
  runCommand,
  draftWarning,
  draftCritical,
  setDraftWarning,
  setDraftCritical,
  applyThresholds,
  commandValid,
  activeWarning,
  activeCritical,
}) => {
  const commands = [
    ['Reset', 'CMD_Reset 0x101', 'border-segula-blue bg-segula-navy hover:bg-segula-blue', () => commandsApi.reset()],
    ['Inject Fault', 'CMD_FaultInject 0x102', 'border-segula-red bg-segula-red/75 hover:bg-segula-red', () => commandsApi.injectFault()],
    ['Enable TX', 'CMD_TxControl 0x103 enable=1', 'border-segula-green bg-segula-green/75 hover:bg-segula-green', () => commandsApi.txControl(true), () => setTxEnabled(true)],
    ['Disable TX', 'CMD_TxControl 0x103 enable=0', 'border-segula-amber bg-segula-amber/75 hover:bg-segula-amber', () => commandsApi.txControl(false), () => setTxEnabled(false)],
    ['Acknowledge Fault', 'CMD_AcknowledgeFault 0x108', 'border-segula-blue bg-segula-navy hover:bg-segula-blue', () => commandsApi.acknowledgeFault()],
    ['Sleep Mode', 'CMD_Sleep 0x107', 'border-segula-line bg-segula-graphite hover:bg-segula-graphite2', () => commandsApi.sleep()],
  ] as const;

  return (
    <section className="rounded-md border border-segula-line bg-segula-navyPanel/92 p-3 shadow-panel">
      <div className="mb-3 flex items-center justify-between">
        <h2 className="text-sm font-bold uppercase tracking-[0.14em]">Command Control</h2>
        <span className={`rounded border px-2 py-1 font-mono text-xs ${txEnabled ? 'border-segula-green/50 bg-segula-green/15 text-segula-green' : 'border-segula-amber/50 bg-segula-amber/15 text-segula-amber'}`}>
          TX {txEnabled ? 'ENABLED' : 'DISABLED'}
        </span>
      </div>
      <div className="grid gap-2 sm:grid-cols-3 xl:grid-cols-6">
        {commands.map(([label, detail, className, handler, optimistic]) => (
          <button
            key={label}
            className={`rounded border px-3 py-2 text-left text-xs font-bold text-white shadow-panel transition ${className}`}
            onClick={() => runCommand(label, detail, handler, optimistic)}
          >
            <span className="block">{label}</span>
            <span className="mt-1 block truncate font-mono text-[10px] font-normal text-white/75">{detail}</span>
          </button>
        ))}
      </div>
      <div className="mt-3 grid gap-2 rounded border border-segula-line bg-segula-graphite/70 p-2 md:grid-cols-[1fr_1fr_auto]">
        <label className="text-xs text-segula-steel">
          Warning threshold
          <input className="mt-1 w-full rounded border border-segula-line bg-segula-navyDark px-3 py-1.5 font-mono text-segula-white outline-none focus:border-segula-blueLight" type="number" value={draftWarning} onChange={(event) => setDraftWarning(event.target.value)} />
        </label>
        <label className="text-xs text-segula-steel">
          Critical threshold
          <input className="mt-1 w-full rounded border border-segula-line bg-segula-navyDark px-3 py-1.5 font-mono text-segula-white outline-none focus:border-segula-blueLight" type="number" value={draftCritical} onChange={(event) => setDraftCritical(event.target.value)} />
        </label>
        <button className="self-end rounded border border-segula-blue bg-segula-navy px-4 py-2 text-sm font-bold text-white transition hover:bg-segula-blue disabled:cursor-not-allowed disabled:border-segula-line disabled:bg-segula-graphite2 disabled:text-segula-steel" disabled={!commandValid} onClick={applyThresholds}>
          Apply
        </button>
      </div>
      <div className={commandValid ? 'mt-2 font-mono text-xs text-segula-steel' : 'mt-2 font-mono text-xs text-segula-red'}>
        Active {activeWarning}C / {activeCritical}C. Warning must be lower than critical.
      </div>
    </section>
  );
};

export default Dashboard;
