/**
 * BMS Backend API Client
 * Handles all REST API calls and WebSocket connections
 */

import axios, { AxiosInstance } from 'axios';

// Configure your Raspberry Pi IP here
// For local testing: http://localhost:8000
// For RPi: http://192.168.x.x:8000 or http://rpi-hostname:8000
const API_BASE_URL = process.env.REACT_APP_API_URL || 'http://localhost:8000';

const api: AxiosInstance = axios.create({
  baseURL: `${API_BASE_URL}/api`,
  headers: {
    'Content-Type': 'application/json',
  },
});

// Types
export interface Telemetry {
  id?: number;
  timestamp: number;
  temperature: number;
  health_status: string;
  temp_rate: number;
  cell_delta: number;
  sensor_status: string;
}

export interface CANFrame {
  id?: number;
  uid?: string;
  timestamp: number;
  received_at?: number;
  client_received_at?: number;
  latency_ms?: number;
  can_id: number;
  dlc: number;
  data: string;
  is_fd: boolean;
  direction?: 'rx' | 'tx';
  decoded_signals?: Record<string, any>;
}

export interface SystemEvent {
  id?: number;
  timestamp: number;
  event_type: string;
  severity: 'info' | 'warning' | 'error' | 'critical';
  message: string;
  data?: Record<string, any>;
}

export interface SystemConfig {
  can_interface: string;
  can_bustype: string;
  telemetry_id: string;
  command_ids: {
    reset: string;
    fault_inject: string;
    tx_control: string;
    thresholds: string;
    sleep: string;
  };
}

// ============================================================================
// Telemetry API
// ============================================================================

export const telemetryApi = {
  /**
   * Get telemetry history
   */
  getHistory: async (hours: number = 24, limit: number = 1000) => {
    try {
      const response = await api.get<Telemetry[]>('/telemetry', {
        params: { hours, limit },
      });
      return response.data;
    } catch (error) {
      console.error('Error fetching telemetry:', error);
      throw error;
    }
  },

  /**
   * Log new telemetry data
   */
  log: async (data: Telemetry) => {
    try {
      const response = await api.post('/telemetry', data);
      return response.data;
    } catch (error) {
      console.error('Error logging telemetry:', error);
      throw error;
    }
  },
};

// ============================================================================
// CAN Frames API
// ============================================================================

export const framesApi = {
  /**
   * Get recent CAN frames
   */
  getRecent: async (limit: number = 100) => {
    try {
      const response = await api.get<CANFrame[]>('/frames', {
        params: { limit },
      });
      return response.data;
    } catch (error) {
      console.error('Error fetching frames:', error);
      throw error;
    }
  },

  /**
   * Log CAN frame
   */
  log: async (data: CANFrame) => {
    try {
      const response = await api.post('/frames', data);
      return response.data;
    } catch (error) {
      console.error('Error logging frame:', error);
      throw error;
    }
  },
};

// ============================================================================
// Events API
// ============================================================================

export const eventsApi = {
  /**
   * Get recent events
   */
  getRecent: async (days: number = 7, limit: number = 100) => {
    try {
      const response = await api.get<SystemEvent[]>('/events', {
        params: { days, limit },
      });
      return response.data;
    } catch (error) {
      console.error('Error fetching events:', error);
      throw error;
    }
  },

  /**
   * Log event
   */
  log: async (data: SystemEvent) => {
    try {
      const response = await api.post('/events', data);
      return response.data;
    } catch (error) {
      console.error('Error logging event:', error);
      throw error;
    }
  },
};

// ============================================================================
// Commands API
// ============================================================================

export const commandsApi = {
  /**
   * Send reset command
   */
  reset: async () => {
    try {
      const response = await api.post('/commands/reset');
      return response.data;
    } catch (error) {
      console.error('Error sending reset:', error);
      throw error;
    }
  },

  /**
   * Send fault injection command
   */
  injectFault: async () => {
    try {
      const response = await api.post('/commands/fault-inject');
      return response.data;
    } catch (error) {
      console.error('Error injecting fault:', error);
      throw error;
    }
  },

  /**
   * Control telemetry transmission
   */
  txControl: async (enable: boolean) => {
    try {
      const response = await api.post('/commands/tx-control', null, {
        params: { enable },
      });
      return response.data;
    } catch (error) {
      console.error('Error controlling TX:', error);
      throw error;
    }
  },

  /**
   * Set temperature thresholds
   */
  setThresholds: async (warning: number, critical: number) => {
    try {
      const response = await api.post('/commands/thresholds', null, {
        params: { warning, critical },
      });
      return response.data;
    } catch (error) {
      console.error('Error setting thresholds:', error);
      throw error;
    }
  },

  /**
   * Send sleep command
   */
  sleep: async () => {
    try {
      const response = await api.post('/commands/sleep');
      return response.data;
    } catch (error) {
      console.error('Error sending sleep:', error);
      throw error;
    }
  },

  /**
   * Acknowledge active or latched fault
   */
  acknowledgeFault: async () => {
    try {
      const response = await api.post('/commands/acknowledge-fault');
      return response.data;
    } catch (error) {
      console.error('Error acknowledging fault:', error);
      throw error;
    }
  },
};

// ============================================================================
// System API
// ============================================================================

export const systemApi = {
  /**
   * Health check (optional - may not be available)
   */
  health: async () => {
    try {
      const response = await api.get('/health');
      return response.data;
    } catch (error) {
      console.warn('Health check not available, continuing...');
      return { status: 'ok' };
    }
  },

  /**
   * Get system configuration
   */
  getConfig: async (): Promise<SystemConfig> => {
    try {
      const response = await api.get<SystemConfig>('/system/config');
      return response.data;
    } catch (error) {
      console.error('Error fetching config:', error);
      throw error;
    }
  },

  /**
   * Get system status
   */
  getStatus: async () => {
    try {
      const response = await api.get('/system/status');
      return response.data;
    } catch (error) {
      console.error('Error fetching status:', error);
      throw error;
    }
  },
};

// ============================================================================
// WebSocket Connection
// ============================================================================

export class BMSWebSocket {
  private ws: WebSocket | null = null;
  private url: string;
  private listeners: Map<string, Set<(data: any) => void>> = new Map();
  private reconnectAttempts = 0;
  private maxReconnectAttempts = Infinity;
  private reconnectDelay = 3000;
  private manualDisconnect = false;

 constructor() {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  
  // BUG: if REACT_APP_API_URL is undefined, this strips nothing from undefined
  const apiUrl = process.env.REACT_APP_API_URL || 'http://localhost:8000';
  const host = apiUrl.replace(/^https?:\/\//, '');
  
  this.url = `${protocol}//${host}/api/ws`;
}

  /**
   * Connect to WebSocket
   */
  connect(): Promise<void> {
    return new Promise((resolve, reject) => {
      try {
        this.manualDisconnect = false;
        if (this.ws && this.ws.readyState === WebSocket.OPEN) {
          resolve();
          return;
        }
        if (this.ws && this.ws.readyState === WebSocket.CONNECTING) {
          const socket = this.ws;
          socket.addEventListener('open', () => resolve(), { once: true });
          socket.addEventListener('error', () => reject(new Error(`WebSocket error: ${this.url}`)), { once: true });
          return;
        }
        const wasReconnect = this.reconnectAttempts > 0;
        this.ws = new WebSocket(this.url);

        this.ws.onopen = () => {
          console.log('✓ WebSocket connected');
          this.reconnectAttempts = 0;
          this.sendMessage({ type: 'subscribe', channels: ['telemetry', 'frames', 'alerts'] });
          if (wasReconnect) {
            telemetryApi.getHistory(1, 50)
              .then((history) => this.emit('telemetry_history_recovered', history))
              .catch((error) => console.warn('Could not refresh telemetry history after reconnect:', error));
          }
          resolve();
        };

        this.ws.onmessage = (event) => {
          try {
            const message = JSON.parse(event.data);
            this.emit(message.type, message.data);
          } catch (error) {
            console.error('Error parsing WebSocket message:', error);
          }
        };

        this.ws.onerror = (event) => {
          const errorMsg = `WebSocket error: ${this.url}`;
          console.error(errorMsg, event);
          reject(new Error(errorMsg));
        };

        this.ws.onclose = (event) => {
          console.log(`WebSocket disconnected (code: ${event.code}, reason: ${event.reason})`);
          if (!this.manualDisconnect) {
            this.attemptReconnect();
          }
        };
      } catch (error) {
        reject(error);
      }
    });
  }

  /**
   * Send message via WebSocket
   */
  sendMessage(message: any): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(message));
    } else {
      console.warn('WebSocket not connected');
    }
  }

  /**
   * Subscribe to message type
   */
  on(type: string, callback: (data: any) => void): void {
    if (!this.listeners.has(type)) {
      this.listeners.set(type, new Set());
    }
    this.listeners.get(type)!.add(callback);
  }

  /**
   * Unsubscribe from message type
   */
  off(type: string, callback: (data: any) => void): void {
    const listeners = this.listeners.get(type);
    if (listeners) {
      listeners.delete(callback);
    }
  }

  /**
   * Emit message to listeners
   */
  private emit(type: string, data: any): void {
    const listeners = this.listeners.get(type);
    if (listeners) {
      listeners.forEach((callback) => {
        try {
          callback(data);
        } catch (error) {
          console.error(`Error in listener for ${type}:`, error);
        }
      });
    }
  }

  /**
   * Attempt reconnection
   */
  private attemptReconnect(): void {
    if (this.reconnectAttempts < this.maxReconnectAttempts) {
      this.reconnectAttempts++;
      console.log(`Reconnecting in ${this.reconnectDelay}ms... (${this.reconnectAttempts})`);
      setTimeout(() => this.connect(), this.reconnectDelay);
    } else {
      console.error('Max reconnection attempts reached');
    }
  }

  /**
   * Disconnect WebSocket
   */
  disconnect(): void {
    this.manualDisconnect = true;
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
  }

  /**
   * Check connection status
   */
  isConnected(): boolean {
    return this.ws !== null && this.ws.readyState === WebSocket.OPEN;
  }
}

export default api;
