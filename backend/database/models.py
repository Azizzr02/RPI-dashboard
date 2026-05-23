"""BMS Database Models - SQLite schema and operations."""

import sqlite3
import os
from datetime import datetime
from typing import List, Dict, Optional, Any
import json


class BMSDatabase:
    """SQLite database for BMS telemetry and event logging."""

    def __init__(self, db_path: str = "bms_data.db"):
        """Initialize database connection and create tables if needed."""
        self.db_path = db_path
        self.connection = None
        self.init_tables()

    def init_tables(self):
        """Create database tables if they don't exist."""
        conn = self._get_connection()
        cursor = conn.cursor()

        # Telemetry table
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS telemetry (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                timestamp REAL NOT NULL,
                temperature REAL,
                health_status TEXT,
                temp_rate REAL,
                cell_delta REAL,
                sensor_status TEXT,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            )
        """)

        # CAN Frames table
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS can_frames (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                timestamp REAL NOT NULL,
                can_id INTEGER NOT NULL,
                dlc INTEGER,
                data BLOB,
                is_fd BOOLEAN,
                decoded_signals TEXT,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            )
        """)

        # Events/Alerts table
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS events (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                timestamp REAL NOT NULL,
                event_type TEXT NOT NULL,
                severity TEXT,
                message TEXT,
                data TEXT,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            )
        """)

        # Commands table
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS commands (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                timestamp REAL NOT NULL,
                command_name TEXT NOT NULL,
                parameters TEXT,
                status TEXT,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            )
        """)

        # System health table
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS system_health (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                timestamp REAL NOT NULL,
                can_connected BOOLEAN,
                last_frame_time REAL,
                frame_count INTEGER,
                error_count INTEGER,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            )
        """)

        # Create indexes for common queries
        cursor.execute("CREATE INDEX IF NOT EXISTS idx_telemetry_timestamp ON telemetry(timestamp)")
        cursor.execute("CREATE INDEX IF NOT EXISTS idx_can_frames_timestamp ON can_frames(timestamp)")
        cursor.execute("CREATE INDEX IF NOT EXISTS idx_events_timestamp ON events(timestamp)")
        cursor.execute("CREATE INDEX IF NOT EXISTS idx_commands_timestamp ON commands(timestamp)")

        conn.commit()
        print("[DB] Tables initialized successfully")

    def _get_connection(self) -> sqlite3.Connection:
        """Get database connection (create if doesn't exist)."""
        if self.connection is None:
            self.connection = sqlite3.connect(self.db_path, check_same_thread=False)
            self.connection.row_factory = sqlite3.Row
        return self.connection

    def log_telemetry(self, temperature: float, health_status: str, temp_rate: float,
                     cell_delta: float, sensor_status: str):
        """Log telemetry data point."""
        conn = self._get_connection()
        cursor = conn.cursor()
        cursor.execute("""
            INSERT INTO telemetry (timestamp, temperature, health_status, temp_rate, cell_delta, sensor_status)
            VALUES (?, ?, ?, ?, ?, ?)
        """, (datetime.now().timestamp(), temperature, health_status, temp_rate, cell_delta, sensor_status))
        conn.commit()

    def log_can_frame(self, can_id: int, dlc: int, data: bytes, is_fd: bool = False,
                     decoded_signals: Optional[Dict[str, Any]] = None):
        """Log raw CAN frame and decoded signals."""
        conn = self._get_connection()
        cursor = conn.cursor()
        signals_json = json.dumps(decoded_signals) if decoded_signals else None
        cursor.execute("""
            INSERT INTO can_frames (timestamp, can_id, dlc, data, is_fd, decoded_signals)
            VALUES (?, ?, ?, ?, ?, ?)
        """, (datetime.now().timestamp(), can_id, dlc, data, is_fd, signals_json))
        conn.commit()

    def log_event(self, event_type: str, severity: str = "info", message: str = "",
                 data: Optional[Dict[str, Any]] = None):
        """Log system event or alert."""
        conn = self._get_connection()
        cursor = conn.cursor()
        data_json = json.dumps(data) if data else None
        cursor.execute("""
            INSERT INTO events (timestamp, event_type, severity, message, data)
            VALUES (?, ?, ?, ?, ?)
        """, (datetime.now().timestamp(), event_type, severity, message, data_json))
        conn.commit()

    def log_command(self, command_name: str, parameters: Optional[Dict[str, Any]] = None,
                   status: str = "sent"):
        """Log command execution."""
        conn = self._get_connection()
        cursor = conn.cursor()
        params_json = json.dumps(parameters) if parameters else None
        cursor.execute("""
            INSERT INTO commands (timestamp, command_name, parameters, status)
            VALUES (?, ?, ?, ?)
        """, (datetime.now().timestamp(), command_name, params_json, status))
        conn.commit()

    def get_telemetry_history(self, hours: int = 24, limit: int = 1000) -> List[Dict]:
        """Get telemetry data from last N hours."""
        conn = self._get_connection()
        cursor = conn.cursor()
        cutoff_time = datetime.now().timestamp() - (hours * 3600)
        cursor.execute("""
            SELECT * FROM telemetry
            WHERE timestamp > ?
            ORDER BY timestamp DESC
            LIMIT ?
        """, (cutoff_time, limit))
        rows = cursor.fetchall()
        return [dict(row) for row in rows]

    def get_recent_events(self, days: int = 7, limit: int = 100) -> List[Dict]:
        """Get recent events."""
        conn = self._get_connection()
        cursor = conn.cursor()
        cutoff_time = datetime.now().timestamp() - (days * 86400)
        cursor.execute("""
            SELECT * FROM events
            WHERE timestamp > ?
            ORDER BY timestamp DESC
            LIMIT ?
        """, (cutoff_time, limit))
        rows = cursor.fetchall()
        return [dict(row) for row in rows]

    def get_can_frames(self, limit: int = 100) -> List[Dict]:
        """Get recent CAN frames."""
        conn = self._get_connection()
        cursor = conn.cursor()
        cursor.execute("""
            SELECT * FROM can_frames
            ORDER BY timestamp DESC
            LIMIT ?
        """, (limit,))
        rows = cursor.fetchall()
        return [dict(row) for row in rows]

    def cleanup_old_data(self, days_to_keep: int = 90):
        """Delete data older than N days (archive strategy)."""
        conn = self._get_connection()
        cursor = conn.cursor()
        cutoff_time = datetime.now().timestamp() - (days_to_keep * 86400)
        cursor.execute("DELETE FROM telemetry WHERE timestamp < ?", (cutoff_time,))
        cursor.execute("DELETE FROM can_frames WHERE timestamp < ?", (cutoff_time,))
        cursor.execute("DELETE FROM events WHERE timestamp < ?", (cutoff_time,))
        cursor.execute("DELETE FROM commands WHERE timestamp < ?", (cutoff_time,))
        conn.commit()
        print(f"[DB] Cleaned data older than {days_to_keep} days")

    def close(self):
        """Close database connection."""
        if self.connection:
            self.connection.close()
            self.connection = None

    def __enter__(self):
        return self

    def __exit__(self, exc_type, exc_val, exc_tb):
        self.close()
