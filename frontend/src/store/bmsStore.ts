/**
 * BMS Store - Zustand state management
 * Manages all global state for the dashboard
 */

import { create } from 'zustand';
import { Telemetry, CANFrame, SystemEvent } from '../services/api';

interface BMSStore {
  // Telemetry
  currentTelemetry: Telemetry | null;
  telemetryHistory: Telemetry[];
  setCurrentTelemetry: (data: Telemetry) => void;
  setTelemetryHistory: (data: Telemetry[]) => void;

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
  analyzerPlaying: boolean;
  setAnalyzerPlaying: (playing: boolean) => void;
  zoom: number;
  setZoom: (zoom: number) => void;
  panOffset: number;
  setPanOffset: (offset: number) => void;
  cursorTimeUs: number;
  setCursorTimeUs: (time: number) => void;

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

  // CAN Frames
  recentFrames: [],
  setRecentFrames: (data) => set({ recentFrames: data }),
  addFrame: (frame) =>
    set((state) => ({
      recentFrames: [frame, ...state.recentFrames.slice(0, 99)],
    })),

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
  warningThreshold: 45,
  criticalThreshold: 60,
  setThresholds: (warning, critical) =>
    set({ warningThreshold: warning, criticalThreshold: critical }),
  txEnabled: true,
  setTxEnabled: (enabled) => set({ txEnabled: enabled }),
  selectedFrame: null,
  setSelectedFrame: (frame) => set({ selectedFrame: frame }),
  analyzerPlaying: true,
  setAnalyzerPlaying: (playing) => set({ analyzerPlaying: playing }),
  zoom: 1,
  setZoom: (zoom) => set({ zoom: Math.max(0.5, Math.min(24, zoom)) }),
  panOffset: 0,
  setPanOffset: (offset) => set({ panOffset: Math.max(0, offset) }),
  cursorTimeUs: 0,
  setCursorTimeUs: (time) => set({ cursorTimeUs: Math.max(0, time) }),

  // UI State
  isLoading: false,
  setLoading: (loading) => set({ isLoading: loading }),
  error: null,
  setError: (error) => set({ error }),
}));

export default useBMSStore;
