/**
 * BMS Store - Zustand state management
 * Manages all global state for the dashboard
 */

import { create } from 'zustand';
import { Telemetry, CANFrame, SystemEvent } from '../services/api';

const FRAME_THROTTLE_MS = 16;
const MAX_FRAME_BUFFER = 1000;
let pendingFrames: CANFrame[] = [];
let frameFlushTimer: ReturnType<typeof setTimeout> | null = null;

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

interface BMSStore {
  // Telemetry
  currentTelemetry: Telemetry | null;
  telemetryHistory: Telemetry[];
  setCurrentTelemetry: (data: Telemetry) => void;
  setTelemetryHistory: (data: Telemetry[]) => void;
  appendTelemetry: (data: Telemetry) => void;
  updateTelemetry: (data: Telemetry) => void;

  // CAN Frames
  recentFrames: CANFrame[];
  setRecentFrames: (data: CANFrame[]) => void;
  addFrame: (frame: CANFrame) => void;

  // Events
  recentEvents: SystemEvent[];
  setRecentEvents: (data: SystemEvent[]) => void;
  addEvent: (event: SystemEvent) => void;

  // System State
  isConnected: boolean;
  setConnected: (connected: boolean) => void;
  warningThreshold: number;
  criticalThreshold: number;
  setThresholds: (warning: number, critical: number) => void;
  txEnabled: boolean;
  setTxEnabled: (enabled: boolean) => void;
  selectedFrame: CANFrame | null;
  setSelectedFrame: (frame: CANFrame | null) => void;

  // UI State
  isLoading: boolean;
  setLoading: (loading: boolean) => void;
  error: string | null;
  setError: (error: string | null) => void;
}

export const useBMSStore = create<BMSStore>((set) => ({
  // Telemetry
  currentTelemetry: null,
  telemetryHistory: [],
  setCurrentTelemetry: (data) => set({ currentTelemetry: data }),
  setTelemetryHistory: (data) => set({ telemetryHistory: data }),
  appendTelemetry: (data) =>
    set((state) => ({
      telemetryHistory: [...state.telemetryHistory.slice(-199), data],
    })),
  updateTelemetry: (data) =>
    set((state) => ({
      currentTelemetry: data,
      telemetryHistory: [...state.telemetryHistory.slice(-199), data],
    })),

  // CAN Frames
  recentFrames: [],
  setRecentFrames: (data) => set({ recentFrames: data }),
  addFrame: (frame) => {
    pendingFrames = [frame, ...pendingFrames].slice(0, MAX_FRAME_BUFFER);
    if (frameFlushTimer !== null) return;

    frameFlushTimer = setTimeout(() => {
      const framesToFlush = pendingFrames;
      pendingFrames = [];
      frameFlushTimer = null;

      set((state) => {
        const nextFrames = [...framesToFlush, ...state.recentFrames].filter((item, index, allFrames) => {
          if (index === 0) return true;
          const previous = allFrames[index - 1];
          return frameSignature(item) !== frameSignature(previous) || Math.abs(item.timestamp - previous.timestamp) > 0.08;
        });
        return { recentFrames: nextFrames.slice(0, MAX_FRAME_BUFFER) };
      });
    }, FRAME_THROTTLE_MS);
  },

  // Events
  recentEvents: [],
  setRecentEvents: (data) => set({ recentEvents: data }),
  addEvent: (event) =>
    set((state) => ({
      recentEvents: [event, ...state.recentEvents.slice(0, 49)],
    })),

  // System State
  isConnected: false,
  setConnected: (connected) => set({ isConnected: connected }),
  warningThreshold: 50,
  criticalThreshold: 70,
  setThresholds: (warning, critical) =>
    set({ warningThreshold: warning, criticalThreshold: critical }),
  txEnabled: true,
  setTxEnabled: (enabled) => set({ txEnabled: enabled }),
  selectedFrame: null,
  setSelectedFrame: (frame) => set({ selectedFrame: frame }),

  // UI State
  isLoading: false,
  setLoading: (loading) => set({ isLoading: loading }),
  error: null,
  setError: (error) => set({ error }),
}));

export default useBMSStore;
