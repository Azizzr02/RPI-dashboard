import React, { useEffect, useMemo, useState } from 'react';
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

type Severity = 'normal' | 'warning' | 'critical';

type WavePoint = {
  timeUs: number;
  canH: number;
  canL: number;
  logic: number;
  bit?: number;
  frameId?: number;
  frameIndex?: number;
  lane: 'stmToRpi' | 'rpiToStm';
};

type DecodeBlock = {
  label: string;
  startUs: number;
  endUs: number;
  color: string;
  frame: CANFrame;
  lane: 'stmToRpi' | 'rpiToStm';
};

type CommandLog = {
  at: number;
  label: string;
  status: 'sent' | 'failed';
  detail: string;
};

const FRAME_COLORS = ['#38bdf8', '#22c55e', '#f59e0b', '#ef4444', '#a78bfa', '#14b8a6'];
const formatHex = (id: number) => `0x${id.toString(16).toUpperCase().padStart(3, '0')}`;
const liveDotClass = (severity: Severity) =>
  severity === 'critical' ? 'bg-rose-400' : severity === 'warning' ? 'bg-amber-400' : 'bg-emerald-400';
const headerAccentClass = (accent: string) =>
  ({
    cyan: 'text-cyan-300',
    emerald: 'text-emerald-300',
    sky: 'text-sky-300',
    amber: 'text-amber-300',
    rose: 'text-rose-300',
  }[accent] || 'text-slate-300');

const frameColor = (canId: number) => FRAME_COLORS[Math.abs(canId) % FRAME_COLORS.length];
const formatTime = (timeUs: number) => {
  if (timeUs >= 1_000_000) return `${(timeUs / 1_000_000).toFixed(3)} s`;
  if (timeUs >= 1000) return `${(timeUs / 1000).toFixed(3)} ms`;
  return `${timeUs.toFixed(1)} us`;
};

const normalizeFrame = (frame: CANFrame, index: number): CANFrame => ({
  ...frame,
  timestamp: frame.timestamp,
  can_id: frame.can_id,
  dlc: frame.dlc,
  data: frame.data,
  is_fd: frame.is_fd,
  decoded_signals: {
    sequence: index,
    ...frame.decoded_signals,
  },
});

const generateWaveform = (frames: CANFrame[], zoom: number, panOffset: number): { points: WavePoint[]; blocks: DecodeBlock[]; spanUs: number } => {
  const visibleCount = Math.max(1, Math.min(18, Math.round(8 / zoom)));
  const visibleFrames = frames.slice().reverse().slice(Math.floor(panOffset), Math.floor(panOffset + visibleCount));
  const points: WavePoint[] = [];
  const blocks: DecodeBlock[] = [];
  let timeUs = 0;
  const bitDuration = 2;

  visibleFrames.forEach((frame, frameIndex) => {
    const frameStart = timeUs;
    const lane = frame.can_id % 2 === 0 ? 'rpiToStm' : 'stmToRpi';
    const bits = `0${frame.can_id.toString(2).padStart(11, '0')}000${frame.dlc
      .toString(2)
      .padStart(4, '0')}${frame.data.replace(/\s/g, '').slice(0, 16)}`;
    Array.from(bits)
      .slice(0, 74)
      .forEach((rawBit, bitIndex) => {
        const bit = rawBit === '0' ? 0 : 1;
        const dominant = bit === 0;
        points.push({
          timeUs,
          canH: dominant ? 4.2 : 2.5,
          canL: dominant ? 0.8 : 2.5,
          logic: dominant ? 0 : 1,
          bit,
          frameId: frame.can_id,
          frameIndex,
          lane,
        });
        points.push({
          timeUs: timeUs + bitDuration,
          canH: dominant ? 4.2 : 2.5,
          canL: dominant ? 0.8 : 2.5,
          logic: dominant ? 0 : 1,
          bit,
          frameId: frame.can_id,
          frameIndex,
          lane,
        });
        timeUs += bitDuration;
        if (bitIndex === 14 || bitIndex === 55) timeUs += bitDuration;
      });
    const frameEnd = timeUs;
    blocks.push(
      { label: `ID ${formatHex(frame.can_id)}`, startUs: frameStart + bitDuration, endUs: frameStart + bitDuration * 13, color: '#d946ef', frame, lane },
      { label: `CTRL`, startUs: frameStart + bitDuration * 14, endUs: frameStart + bitDuration * 20, color: '#c084fc', frame, lane },
      { label: `DLC ${frame.dlc}`, startUs: frameStart + bitDuration * 21, endUs: frameStart + bitDuration * 26, color: '#a855f7', frame, lane },
      { label: `DATA ${frame.data}`, startUs: frameStart + bitDuration * 27, endUs: frameStart + bitDuration * 58, color: '#9333ea', frame, lane },
      { label: `CRC ${frame.decoded_signals?.crc === 'WARN' ? '0x4E237' : 'OK'}`, startUs: Math.max(frameStart + bitDuration * 59, frameEnd - bitDuration * 14), endUs: frameEnd - bitDuration * 2, color: '#ec4899', frame, lane },
    );
    timeUs += bitDuration * 10 + frameIndex * 2;
  });

  return { points, blocks, spanUs: timeUs };
};

const getSeverity = (telemetry: Telemetry | null, warning: number, critical: number): Severity => {
  const temp = telemetry?.temperature ?? 25;
  if (temp >= critical) return 'critical';
  if (temp >= warning) return 'warning';
  return 'normal';
};

const Dashboard: React.FC<{ transportLabel?: string }> = ({ transportLabel = 'REST API' }) => {
  const {
    currentTelemetry,
    telemetryHistory,
    recentFrames,
    warningThreshold,
    criticalThreshold,
    setThresholds,
    setSelectedFrame,
    selectedFrame,
    analyzerPlaying,
    setAnalyzerPlaying,
    zoom,
    setZoom,
    panOffset,
    setPanOffset,
    cursorTimeUs,
    setCursorTimeUs,
    txEnabled,
    setTxEnabled,
  } = useBMSStore();

  const [commandLog, setCommandLog] = useState<CommandLog[]>([]);
  const [toast, setToast] = useState<string>('');
  const [mode, setMode] = useState<'live' | 'recorded'>('live');
  const [draftWarning, setDraftWarning] = useState(warningThreshold.toString());
  const [draftCritical, setDraftCritical] = useState(criticalThreshold.toString());

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.target instanceof HTMLInputElement) return;
      if (event.code === 'Space') {
        event.preventDefault();
        setAnalyzerPlaying(!analyzerPlaying);
      }
      if (event.key === '+') setZoom(zoom * 1.25);
      if (event.key === '-') setZoom(zoom / 1.25);
      if (event.key === 'ArrowRight') setPanOffset(panOffset + 2);
      if (event.key === 'ArrowLeft') setPanOffset(Math.max(0, panOffset - 2));
      if (event.key.toLowerCase() === 'r') {
        setZoom(1);
        setPanOffset(0);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [analyzerPlaying, panOffset, setAnalyzerPlaying, setPanOffset, setZoom, zoom]);

  const frames = useMemo(() => recentFrames.slice(0, 60).map(normalizeFrame), [recentFrames]);
  const selected = selectedFrame || frames[0];
  const analyzer = useMemo(() => generateWaveform(frames, zoom, panOffset), [frames, zoom, panOffset]);
  const severity = getSeverity(currentTelemetry, warningThreshold, criticalThreshold);
  const fps = Math.min(99, Math.max(0, frames.length));
  const avgLatency = selected ? Math.max(0.4, (Date.now() / 1000 - selected.timestamp) * 1000) : 0;
  const errorCount = frames.filter((frame) => frame.decoded_signals?.crc === 'WARN').length;
  const commandValid = Number(draftWarning) > -40 && Number(draftWarning) < Number(draftCritical);

  const telemetry = currentTelemetry || {
    timestamp: Date.now() / 1000,
    temperature: 0,
    health_status: 'No Data',
    temp_rate: 0,
    cell_delta: 0,
    sensor_status: 'Disconnected',
  };

  const chartData = telemetryHistory.slice(-50).map((point, i) => {
    const nearestFrame = frames.length
      ? frames.reduce((nearest, frame) => (
        Math.abs(frame.timestamp - point.timestamp) < Math.abs(nearest.timestamp - point.timestamp) ? frame : nearest
      ), frames[0])
      : undefined;
    return ({
      time: i,
      timestamp: point.timestamp,
      temperature: Number(point.temperature.toFixed(1)),
      warning: warningThreshold,
      critical: criticalThreshold,
      frameId: nearestFrame?.can_id,
      frameTimestamp: nearestFrame?.timestamp,
    });
  });

  const runCommand = async (label: string, detail: string, handler: () => Promise<unknown>, optimistic?: () => void) => {
    optimistic?.();
    try {
      await handler();
      setToast(`${label} sent`);
      setCommandLog((items) => [{ at: Date.now(), label, status: 'sent' as const, detail }, ...items].slice(0, 5));
    } catch {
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

  const selectFrameAndLocate = (frame: CANFrame, indexHint = 0) => {
    setSelectedFrame(frame);
    const frameIndex = frames.findIndex((item) => item.timestamp === frame.timestamp && item.can_id === frame.can_id);
    setPanOffset(Math.max(0, (frameIndex >= 0 ? frameIndex : indexHint) - 2));
    setCursorTimeUs(Math.max(0, (frameIndex >= 0 ? frameIndex : indexHint) * Math.max(12, 96 / zoom)));
  };

  return (
    <div className="min-h-screen p-3 text-slate-100 sm:p-5 xl:p-6">
      <header className="mb-4 flex flex-col gap-3 rounded-lg border border-slate-700/70 bg-slate-950/80 px-4 py-3 shadow-instrument backdrop-blur lg:flex-row lg:items-center lg:justify-between">
        <div>
          <div className="text-[11px] font-semibold uppercase tracking-[0.28em] text-cyan-300">BMS CAN-FD Workbench</div>
          <h1 className="mt-1 text-2xl font-black tracking-normal text-white lg:text-3xl">BMS TELEMETRY DASHBOARD</h1>
        </div>
        <div className="grid grid-cols-2 gap-2 font-mono text-xs sm:grid-cols-5">
          <HeaderStat label="Mode" value={mode.toUpperCase()} accent="cyan" />
          <HeaderStat label="Frames" value={String(frames.length)} accent="emerald" />
          <HeaderStat label="FPS" value={fps.toFixed(0)} accent="sky" />
          <HeaderStat label="Latency" value={`${avgLatency.toFixed(1)} ms`} accent="amber" />
          <HeaderStat label="Errors" value={String(errorCount)} accent="rose" />
        </div>
        <div className="flex items-center gap-2">
          <span className={`h-2.5 w-2.5 rounded-full ${liveDotClass(severity)} shadow-glow animate-pulse`} />
          <span className="font-mono text-xs text-slate-300">{transportLabel}</span>
          <select
            value={mode}
            onChange={(event) => setMode(event.target.value as 'live' | 'recorded')}
            className="rounded-md border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-slate-100"
          >
            <option value="live">Live</option>
            <option value="recorded">Recorded</option>
          </select>
        </div>
      </header>

      {toast && <div className="fixed right-5 top-5 z-50 rounded-md border border-cyan-400/40 bg-cyan-950 px-4 py-3 text-sm text-cyan-100 shadow-glow">{toast}</div>}

      <section className="mb-4 grid gap-3 md:grid-cols-2 xl:grid-cols-6">
        <MetricCard label="Temperature" value={`${telemetry.temperature.toFixed(1)}\u00b0C`} state={severity} detail={`Warn ${warningThreshold}\u00b0C / Critical ${criticalThreshold}\u00b0C`} />
        <MetricCard label="Health Status" value={telemetry.health_status} state={severity} detail="Fault latch monitored" pulse />
        <MetricCard label="Temp Rate" value={`${telemetry.temp_rate.toFixed(2)}\u00b0C/s`} state={Math.abs(telemetry.temp_rate) > 0.28 ? 'warning' : 'normal'} detail={telemetry.temp_rate >= 0 ? 'Rising trend' : 'Cooling trend'} />
        <MetricCard label="Cell Delta" value={`${Number(telemetry.cell_delta).toFixed(0)} mV`} state={telemetry.cell_delta > 45 ? 'warning' : 'normal'} detail="Max cell imbalance" />
        <MetricCard label="Sensor Status" value={telemetry.sensor_status} state={telemetry.sensor_status === 'Online' ? 'normal' : 'warning'} detail="ADC path active" pulse />
        <MetricCard label="TX Status" value={txEnabled ? 'Enabled' : 'Disabled'} state={txEnabled ? 'normal' : 'warning'} detail="CAN-FD publisher" pulse={txEnabled} />
      </section>

      <section className="grid gap-4 xl:grid-cols-[minmax(0,1.2fr)_minmax(480px,0.8fr)]">
        <section className="rounded-lg border border-slate-700/80 bg-slate-950/80 p-4 shadow-instrument">
          <div className="mb-3 flex items-center justify-between">
            <div>
              <h2 className="text-sm font-bold uppercase tracking-[0.18em]">Temperature Trend</h2>
              <p className="font-mono text-xs text-slate-400">Click any point to locate the nearest CAN frame in the analyzer</p>
            </div>
            <span className="font-mono text-xs text-slate-400">10 Hz buffer</span>
          </div>
          <div className="h-52">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart
                data={chartData}
                onClick={(state) => {
                  const point = (state as any)?.activePayload?.[0]?.payload;
                  const frame = frames.find((item) => item.timestamp === point?.frameTimestamp && item.can_id === point?.frameId);
                  if (frame) selectFrameAndLocate(frame);
                }}
              >
                <CartesianGrid stroke="#233047" strokeDasharray="3 8" />
                <XAxis dataKey="time" tick={{ fill: '#94a3b8', fontSize: 10 }} stroke="#475569" />
                <YAxis stroke="#475569" tick={{ fill: '#94a3b8', fontSize: 11 }} />
                <Tooltip content={<TemperatureTooltip />} cursor={{ stroke: '#22d3ee' }} />
                <ReferenceLine y={warningThreshold} stroke="#f59e0b" strokeDasharray="6 5" label={{ value: `${warningThreshold}C`, fill: '#fbbf24', fontSize: 10 }} />
                <ReferenceLine y={criticalThreshold} stroke="#ef4444" strokeDasharray="6 5" label={{ value: `${criticalThreshold}C`, fill: '#f87171', fontSize: 10 }} />
                {selected && <ReferenceLine x={chartData.find((point) => point.frameTimestamp === selected.timestamp)?.time} stroke="#a78bfa" strokeWidth={2} />}
                <Line type="monotone" dataKey="temperature" stroke="#22d3ee" strokeWidth={2.5} dot={{ r: 2, fill: '#22d3ee' }} activeDot={{ r: 6, fill: '#f8fafc', stroke: '#22d3ee' }} />
              </LineChart>
            </ResponsiveContainer>
          </div>
          <div className="mt-3 rounded-md border border-slate-800 bg-slate-900/70 px-3 py-2 font-mono text-xs text-slate-300">
            Active thresholds: warning {warningThreshold}\u00b0C / critical {criticalThreshold}\u00b0C
          </div>
        </section>

        <DecodedFrames frames={frames.slice(0, 40)} selected={selected} onSelect={selectFrameAndLocate} />
      </section>

      <main className="mt-4">
        <section className="rounded-lg border border-slate-700/80 bg-slate-950/80 shadow-instrument">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 px-4 py-3">
            <div>
              <h2 className="text-sm font-bold uppercase tracking-[0.18em] text-slate-100">CAN Bus Logic Analyzer</h2>
              <p className="font-mono text-xs text-slate-400">Stacked digital decode / cursor {formatTime(cursorTimeUs)} / window {formatTime(analyzer.spanUs)}</p>
            </div>
            <div className="flex items-center gap-2">
              <button className="rounded-md border border-slate-700 bg-slate-900 px-3 py-1.5 text-sm hover:border-cyan-400" onClick={() => setAnalyzerPlaying(!analyzerPlaying)}>
                {analyzerPlaying ? 'Pause' : 'Play'}
              </button>
              <button className="rounded-md border border-slate-700 bg-slate-900 px-3 py-1.5 text-sm hover:border-cyan-400" onClick={() => setZoom(zoom / 1.25)}>-</button>
              <span className="w-16 text-center font-mono text-xs text-slate-300">{zoom.toFixed(1)}x</span>
              <button className="rounded-md border border-slate-700 bg-slate-900 px-3 py-1.5 text-sm hover:border-cyan-400" onClick={() => setZoom(zoom * 1.25)}>+</button>
              <button className="rounded-md border border-slate-700 bg-slate-900 px-3 py-1.5 text-sm hover:border-cyan-400" onClick={() => { setPanOffset(0); setZoom(1); }}>Reset</button>
            </div>
          </div>

          <LogicAnalyzerView
            points={analyzer.points}
            blocks={analyzer.blocks}
            spanUs={analyzer.spanUs}
            cursorTimeUs={cursorTimeUs}
            selected={selected}
            zoom={zoom}
            onCursor={setCursorTimeUs}
            onSelectFrame={selectFrameAndLocate}
            onZoom={(factor) => setZoom(zoom * factor)}
          />

          <div className="border-t border-slate-800 px-4 py-3">
            <div className="mb-2 flex items-center justify-between text-xs uppercase tracking-[0.16em] text-slate-400">
              <span>Frame Timeline</span>
              <span>Delta T: {frames[1] ? Math.abs((frames[0].timestamp - frames[1].timestamp) * 1000).toFixed(2) : '0.00'} ms</span>
            </div>
            <div className="flex h-12 items-end gap-1 overflow-x-auto rounded-md bg-slate-900/80 p-2">
              {frames.slice(0, 50).map((frame, index) => (
                <button
                  key={`${frame.timestamp}-${index}`}
                  title={`${formatHex(frame.can_id)} @ ${new Date(frame.timestamp * 1000).toLocaleTimeString()}`}
                  onClick={() => {
                    selectFrameAndLocate(frame, index);
                  }}
                  className="h-full min-w-[7px] rounded-sm transition hover:scale-y-110"
                  style={{ backgroundColor: frameColor(frame.can_id), opacity: selected?.timestamp === frame.timestamp ? 1 : 0.62 }}
                />
              ))}
            </div>
          </div>
        </section>
      </main>

      <section className="mt-4 grid gap-4 xl:grid-cols-[minmax(0,0.8fr)_minmax(420px,0.55fr)]">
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
        <FrameDetails frame={selected} latencyMs={avgLatency} />
      </section>

      <footer className="mt-4 rounded-lg border border-slate-800 bg-slate-950/80 px-4 py-3">
        <div className="mb-2 text-xs font-bold uppercase tracking-[0.18em] text-slate-400">Command Results</div>
        <div className="grid gap-2 md:grid-cols-5">
          {commandLog.length === 0 ? (
            <div className="font-mono text-xs text-slate-500">No commands sent this session.</div>
          ) : (
            commandLog.map((item) => (
              <div key={`${item.at}-${item.label}`} className="rounded-md border border-slate-800 bg-slate-900/70 p-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-100">{item.label}</span>
                  <span className={item.status === 'sent' ? 'text-xs text-emerald-300' : 'text-xs text-amber-300'}>{item.status}</span>
                </div>
                <div className="mt-1 font-mono text-[11px] text-slate-400">{new Date(item.at).toLocaleTimeString()}</div>
                <div className="mt-1 text-[11px] text-slate-400">{item.detail}</div>
              </div>
            ))
          )}
        </div>
      </footer>
    </div>
  );
};

const HeaderStat: React.FC<{ label: string; value: string; accent: string }> = ({ label, value, accent }) => (
  <div className="rounded-md border border-slate-800 bg-slate-900/70 px-3 py-2">
    <div className="text-[10px] uppercase tracking-[0.18em] text-slate-500">{label}</div>
    <div className={`${headerAccentClass(accent)} mt-1 text-sm font-bold`}>{value}</div>
  </div>
);

const TemperatureTooltip: React.FC<any> = ({ active, payload }) => {
  if (!active || !payload?.length) return null;
  const point = payload[0].payload;
  return (
    <div className="rounded-md border border-slate-700 bg-slate-950/95 p-3 font-mono text-xs shadow-glow">
      <div className="text-cyan-300">{Number(point.temperature).toFixed(1)} C</div>
      <div className="text-slate-300">Nearest frame {point.frameId ? formatHex(point.frameId) : 'waiting'}</div>
      <div className="text-slate-500">{new Date(point.timestamp * 1000).toLocaleTimeString()}</div>
    </div>
  );
};

const LogicAnalyzerView: React.FC<{
  points: WavePoint[];
  blocks: DecodeBlock[];
  spanUs: number;
  cursorTimeUs: number;
  selected?: CANFrame;
  zoom: number;
  onCursor: (timeUs: number) => void;
  onSelectFrame: (frame: CANFrame) => void;
  onZoom: (factor: number) => void;
}> = ({ points, blocks, spanUs, cursorTimeUs, selected, zoom, onCursor, onSelectFrame, onZoom }) => {
  const width = 2400;
  const height = 760;
  const labelWidth = 150;
  const top = 66;
  const rowHeight = 174;
  const laneTop = {
    stmToRpi: top + 34,
    rpiToStm: top + rowHeight + 72,
  };
  const plotWidth = width - labelWidth - 16;
  const safeSpan = Math.max(spanUs, 1);
  const x = (timeUs: number) => labelWidth + (timeUs / safeSpan) * plotWidth;
  const ticks = Array.from({ length: 6 }, (_, i) => (safeSpan / 5) * i);

  const canPathForLane = (lane: 'stmToRpi' | 'rpiToStm') => points.filter((point) => point.lane === lane).reduce((path, point, index, lanePoints) => {
    const y = laneTop[lane] + (point.logic ? 26 : 116);
    const px = x(point.timeUs);
    if (index === 0) return `M ${px} ${y}`;
    const prev = lanePoints[index - 1];
    const prevY = laneTop[lane] + (prev.logic ? 26 : 116);
    return `${path} L ${px} ${prevY} L ${px} ${y}`;
  }, '');

  const cursorX = x(Math.min(cursorTimeUs, safeSpan));
  const selectedBlock = selected
    ? blocks.find((block) => block.frame.timestamp === selected.timestamp && block.frame.can_id === selected.can_id)
    : undefined;

  return (
    <div
      className="logic-grid overflow-hidden border-t border-slate-800 bg-[#171717]"
      onWheel={(event) => {
        event.preventDefault();
        onZoom(event.deltaY < 0 ? 1.18 : 1 / 1.18);
      }}
    >
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="h-[760px] w-full cursor-crosshair select-none"
        role="img"
        aria-label="CAN frame logic analyzer"
        onClick={(event) => {
          const rect = event.currentTarget.getBoundingClientRect();
          const relative = (event.clientX - rect.left) / rect.width;
          const time = Math.max(0, (relative * width - labelWidth) / plotWidth) * safeSpan;
          onCursor(time);
          const block = blocks.find((item) => time >= item.startUs && time <= item.endUs);
          if (block) onSelectFrame(block.frame);
        }}
      >
        <rect x="0" y="0" width={width} height={height} fill="#171717" />
        <rect x="0" y={top - 12} width={labelWidth - 6} height={height - top + 10} fill="#111827" />
        {ticks.map((tick) => (
          <g key={tick}>
            <line x1={x(tick)} x2={x(tick)} y1={18} y2={height} stroke="#475569" strokeDasharray="4 5" opacity="0.6" />
            <text x={x(tick) + 4} y={24} fill="#f8fafc" fontFamily="JetBrains Mono, monospace" fontSize="12" fontWeight="700">
              {formatTime(tick)}
            </text>
          </g>
        ))}

        {([
          { key: 'stmToRpi' as const, label: 'CH0', name: 'STM32 -> RPi', color: '#eab308' },
          { key: 'rpiToStm' as const, label: 'CH1', name: 'RPi -> STM32', color: '#38bdf8' },
        ]).map((channel) => {
          const yTop = laneTop[channel.key] - 20;
          return (
            <g key={channel.key}>
              <rect x="0" y={yTop} width={6} height={rowHeight} fill={channel.color} />
              <rect x="8" y={yTop} width={labelWidth - 18} height={rowHeight} fill="#111827" stroke="#1f2937" />
              <line x1={0} x2={width} y1={yTop} y2={yTop} stroke="#334155" />
              <line x1={labelWidth} x2={width - 12} y1={laneTop[channel.key] + 26} y2={laneTop[channel.key] + 26} stroke="#334155" strokeDasharray="4 6" />
              <line x1={labelWidth} x2={width - 12} y1={laneTop[channel.key] + 116} y2={laneTop[channel.key] + 116} stroke="#334155" strokeDasharray="4 6" />
              <text x={22} y={yTop + 30} fill="#e5e7eb" fontFamily="JetBrains Mono, monospace" fontSize="15" fontWeight="800">
                {channel.label}
              </text>
              <text x={22} y={yTop + 52} fill="#d1d5db" fontFamily="JetBrains Mono, monospace" fontSize="12">{channel.name}</text>
              <text x={labelWidth - 42} y={laneTop[channel.key] + 31} fill="#d1d5db" fontFamily="JetBrains Mono, monospace" fontSize="13">H</text>
              <text x={labelWidth - 42} y={laneTop[channel.key] + 121} fill="#d1d5db" fontFamily="JetBrains Mono, monospace" fontSize="13">L</text>
              <circle cx={28} cy={yTop + 80} r="5" fill={channel.color} />
              <text x={42} y={yTop + 84} fill={channel.color} fontFamily="JetBrains Mono, monospace" fontSize="12" fontWeight="700">CAN-FD</text>
            </g>
          );
        })}

        {blocks.map((block) => {
          const blockX = x(block.startUs);
          const blockW = Math.max(10, x(block.endUs) - blockX);
          const isSelected = selected?.timestamp === block.frame.timestamp && selected?.can_id === block.frame.can_id;
          return (
            <g
              key={`${block.label}-${block.startUs}`}
              onClick={(event) => {
                event.stopPropagation();
                onCursor(block.startUs);
                onSelectFrame(block.frame);
              }}
            >
              <rect
                x={blockX}
                y={laneTop[block.lane] - 32}
                width={blockW}
                height={26}
                rx={2}
                fill={block.color}
                stroke={isSelected ? '#f8fafc' : block.color}
                strokeWidth={isSelected ? 2 : 0}
                opacity={isSelected ? 1 : 0.92}
              />
              <text x={blockX + 6} y={laneTop[block.lane] - 14} fill="#111827" fontFamily="JetBrains Mono, monospace" fontSize="13" fontWeight="900">
                {zoom > 0.9 ? block.label : block.label.split(' ')[0]}
              </text>
            </g>
          );
        })}

        {selectedBlock && (
          <rect
            x={x(selectedBlock.startUs)}
            y={laneTop[selectedBlock.lane] - 38}
            width={Math.max(18, x(selectedBlock.endUs) - x(selectedBlock.startUs))}
            height={126}
            fill="none"
            stroke="#22d3ee"
            strokeWidth="2"
            strokeDasharray="5 4"
          />
        )}

        <path d={canPathForLane('stmToRpi')} fill="none" stroke="#d6c40f" strokeWidth="4.5" strokeLinejoin="miter" />
        <path d={canPathForLane('rpiToStm')} fill="none" stroke="#38bdf8" strokeWidth="4.5" strokeLinejoin="miter" />
        {selectedBlock && (
          <g>
            <line x1={x(selectedBlock.startUs)} x2={x(selectedBlock.endUs)} y1={height - 54} y2={height - 54} stroke="#f8fafc" strokeWidth="2" />
            <line x1={x(selectedBlock.startUs)} x2={x(selectedBlock.startUs)} y1={height - 66} y2={height - 42} stroke="#f8fafc" strokeWidth="2" />
            <line x1={x(selectedBlock.endUs)} x2={x(selectedBlock.endUs)} y1={height - 66} y2={height - 42} stroke="#f8fafc" strokeWidth="2" />
            <text x={(x(selectedBlock.startUs) + x(selectedBlock.endUs)) / 2 - 58} y={height - 68} fill="#f8fafc" fontFamily="JetBrains Mono, monospace" fontSize="14" fontWeight="800">
              Frame width: {formatTime(selectedBlock.endUs - selectedBlock.startUs)}
            </text>
          </g>
        )}
        <line x1={cursorX} x2={cursorX} y1={18} y2={height} stroke="#22d3ee" strokeWidth="2" />
        <text x={cursorX + 6} y={height - 12} fill="#67e8f9" fontFamily="JetBrains Mono, monospace" fontSize="12">
          {formatTime(cursorTimeUs)}
        </text>
      </svg>
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-800 px-4 py-2 font-mono text-xs text-slate-400">
        <span>Mouse wheel zooms from microsecond bit timing to second-scale capture windows.</span>
        <span>Visible span {formatTime(spanUs)} / zoom {zoom.toFixed(1)}x</span>
      </div>
    </div>
  );
};

const MetricCard: React.FC<{ label: string; value: string; detail: string; state: Severity; pulse?: boolean }> = ({
  label,
  value,
  detail,
  state,
  pulse,
}) => {
  const palette = {
    normal: 'border-emerald-400/40 bg-emerald-950/20 text-emerald-300',
    warning: 'border-amber-400/50 bg-amber-950/20 text-amber-300',
    critical: 'border-rose-400/60 bg-rose-950/30 text-rose-300',
  }[state];
  return (
    <article className={`rounded-lg border ${palette} p-4 shadow-glow`} title={detail}>
      <div className="flex items-center justify-between">
        <span className="text-xs font-semibold uppercase tracking-[0.16em] text-slate-400">{label}</span>
        <span className={`h-2.5 w-2.5 rounded-full bg-current ${pulse ? 'animate-pulse' : ''}`} />
      </div>
      <div className="mt-3 min-h-9 font-mono text-2xl font-black text-slate-50">{value}</div>
      <div className="mt-2 text-xs text-slate-400">{detail}</div>
    </article>
  );
};

const DecodedFrames: React.FC<{ frames: CANFrame[]; selected?: CANFrame; onSelect: (frame: CANFrame) => void }> = ({ frames, selected, onSelect }) => (
  <section className="rounded-lg border border-slate-700/80 bg-slate-950/80 shadow-instrument">
    <div className="border-b border-slate-800 px-4 py-3">
      <h2 className="text-sm font-bold uppercase tracking-[0.18em]">Decoded Frames</h2>
    </div>
    <div className="max-h-[500px] overflow-auto">
      <table className="w-full min-w-[720px] text-left text-xs">
        <thead className="sticky top-0 bg-slate-950 text-[11px] uppercase tracking-[0.14em] text-slate-500">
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
            const temp = Number(frame.decoded_signals?.temperature ?? 25);
            const severity = temp > 60 ? 'critical' : temp > 45 ? 'warning' : 'normal';
            return (
              <tr
                key={`${frame.timestamp}-${frame.can_id}-${index}`}
                onClick={() => onSelect(frame)}
                className={`cursor-pointer border-t border-slate-900 hover:bg-slate-800/70 ${
                  selected?.timestamp === frame.timestamp ? 'bg-cyan-950/40' : ''
                }`}
              >
                <td className="px-3 py-2 text-slate-400">{new Date(frame.timestamp * 1000).toLocaleTimeString()}</td>
                <td className="px-3 py-2" style={{ color: frameColor(frame.can_id) }}>{formatHex(frame.can_id)}</td>
                <td className="px-3 py-2 text-slate-300">{frame.dlc}</td>
                <td className="px-3 py-2 text-slate-300">{frame.data}</td>
                <td className="px-3 py-2 text-slate-400">{temp.toFixed(1)}C / {frame.decoded_signals?.cell_delta ?? 0}mV</td>
                <td className={`px-3 py-2 ${severity === 'critical' ? 'text-rose-300' : severity === 'warning' ? 'text-amber-300' : 'text-emerald-300'}`}>
                  {severity.toUpperCase()}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  </section>
);

const FrameDetails: React.FC<{ frame?: CANFrame; latencyMs: number }> = ({ frame, latencyMs }) => {
  if (!frame) return null;
  const signals = frame.decoded_signals || {};
  return (
    <section className="rounded-lg border border-slate-700/80 bg-slate-950/80 p-4 shadow-instrument">
      <div className="mb-3 flex items-center justify-between">
        <h2 className="text-sm font-bold uppercase tracking-[0.18em]">Frame Details</h2>
        <span className="font-mono text-xs text-cyan-300">{formatHex(frame.can_id)}</span>
      </div>
      <div className="grid grid-cols-2 gap-2 font-mono text-xs lg:grid-cols-5 xl:grid-cols-2">
        {[
          ['Temperature', `${Number(signals.temperature ?? 0).toFixed(1)} C`],
          ['Health', signals.health_status ?? 'Healthy'],
          ['Temp Rate', `${Number(signals.temp_rate ?? 0).toFixed(2)} C/s`],
          ['Cell Delta', `${signals.cell_delta ?? 0} mV`],
          ['Sensor', signals.sensor_status ?? 'Online'],
          ['CRC', signals.crc ?? 'OK'],
          ['SOF/RTR/IDE', '0 / 0 / 0'],
          ['FDF/BRS/ESI', `${frame.is_fd ? 1 : 0} / 1 / 0`],
          ['Latency', `${latencyMs.toFixed(1)} ms`],
          ['Reception', new Date(frame.timestamp * 1000).toLocaleTimeString()],
        ].map(([label, value]) => (
          <div key={label} className="rounded-md border border-slate-800 bg-slate-900/70 p-2">
            <div className="text-[10px] uppercase tracking-[0.14em] text-slate-500">{label}</div>
            <div className="mt-1 text-slate-100">{value}</div>
          </div>
        ))}
      </div>
    </section>
  );
};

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
    ['Reset', 'CMD_Reset 0x101', 'bg-sky-600 hover:bg-sky-500', () => commandsApi.reset()],
    ['Inject Fault', 'CMD_FaultInject 0x102', 'bg-rose-600 hover:bg-rose-500', () => commandsApi.injectFault()],
    ['Enable TX', 'CMD_TxControl enable=1', 'bg-emerald-600 hover:bg-emerald-500', () => commandsApi.txControl(true), () => setTxEnabled(true)],
    ['Disable TX', 'CMD_TxControl enable=0', 'bg-amber-600 hover:bg-amber-500', () => commandsApi.txControl(false), () => setTxEnabled(false)],
    ['Acknowledge Fault', 'CMD_AcknowledgeFault 0x108', 'bg-cyan-600 hover:bg-cyan-500', () => commandsApi.acknowledgeFault()],
    ['Sleep Mode', 'CMD_Sleep 0x107', 'bg-violet-600 hover:bg-violet-500', () => commandsApi.sleep()],
  ] as const;

  return (
    <section className="rounded-lg border border-slate-700/80 bg-slate-950/80 p-3 shadow-instrument">
      <div className="mb-3 flex items-center justify-between">
        <h2 className="text-sm font-bold uppercase tracking-[0.18em]">Command Control</h2>
        <span className={`rounded-full px-2 py-1 font-mono text-xs ${txEnabled ? 'bg-emerald-500/15 text-emerald-300' : 'bg-amber-500/15 text-amber-300'}`}>
          TX {txEnabled ? 'ENABLED' : 'DISABLED'}
        </span>
      </div>
      <div className="grid gap-2 sm:grid-cols-3 xl:grid-cols-6">
        {commands.map(([label, detail, className, handler, optimistic]) => (
          <button
            key={label}
            className={`rounded-md px-3 py-2 text-left text-xs font-bold text-white shadow-lg transition ${className}`}
            onClick={() => runCommand(label, detail, handler, optimistic)}
          >
            <span className="block">{label}</span>
            <span className="mt-1 block truncate font-mono text-[10px] font-normal text-white/75">{detail}</span>
          </button>
        ))}
      </div>
      <div className="mt-3 grid gap-2 rounded-md border border-slate-800 bg-slate-900/70 p-2 md:grid-cols-[1fr_1fr_auto]">
        <label className="text-xs text-slate-400">
          Warning threshold
          <input className="mt-1 w-full rounded-md border border-slate-700 bg-slate-950 px-3 py-1.5 font-mono text-slate-100 outline-none focus:border-cyan-400" type="number" value={draftWarning} onChange={(event) => setDraftWarning(event.target.value)} />
        </label>
        <label className="text-xs text-slate-400">
          Critical threshold
          <input className="mt-1 w-full rounded-md border border-slate-700 bg-slate-950 px-3 py-1.5 font-mono text-slate-100 outline-none focus:border-cyan-400" type="number" value={draftCritical} onChange={(event) => setDraftCritical(event.target.value)} />
        </label>
        <button className="self-end rounded-md bg-cyan-600 px-4 py-2 text-sm font-bold text-white disabled:cursor-not-allowed disabled:bg-slate-700" disabled={!commandValid} onClick={applyThresholds}>
          Apply
        </button>
      </div>
      <div className={commandValid ? 'mt-2 font-mono text-xs text-slate-400' : 'mt-2 font-mono text-xs text-rose-300'}>
        Active {activeWarning}C / {activeCritical}C. Warning must be lower than critical.
      </div>
    </section>
  );
};

export default Dashboard;
