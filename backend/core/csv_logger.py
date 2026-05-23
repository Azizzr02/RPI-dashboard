# csv_logger.py
# Buffered CSV logger that writes data in batches to avoid disk I/O per frame

import csv
import time
import threading
import os
from . import bms_config

class CsvLogger:
    def __init__(self, filename=bms_config.LOG_FILE):
        self.filename = filename
        self.buffer = []               # list of dictionaries (rows)
        self.lock = threading.Lock()   # protects buffer from concurrent access
        self.flush_interval = bms_config.LOG_FLUSH_INTERVAL   # seconds
        self._stop_flush = False
        self._flush_thread = None
        # Ensure the logs directory exists
        os.makedirs(os.path.dirname(filename), exist_ok=True)

    def start(self):
        """Start the background flush thread."""
        self._flush_thread = threading.Thread(target=self._flush_loop, daemon=True)
        self._flush_thread.start()

    def stop(self):
        """Stop the flush thread and write any remaining buffered rows."""
        self._stop_flush = True
        if self._flush_thread:
            self._flush_thread.join(timeout=2.0)
        self.flush()   # final write

    def log(self, **fields):
        """Add a dictionary of fields to the buffer."""
        with self.lock:
            self.buffer.append(fields)

    def flush(self):
        """Write all buffered rows to the CSV file."""
        with self.lock:
            if not self.buffer:
                return
            # Check if file exists to decide whether to write header
            file_exists = os.path.exists(self.filename)
            with open(self.filename, 'a', newline='') as f:
                writer = csv.DictWriter(f, fieldnames=self.buffer[0].keys())
                if not file_exists:
                    writer.writeheader()
                writer.writerows(self.buffer)
            self.buffer.clear()

    def _flush_loop(self):
        """Background loop: flush every flush_interval seconds."""
        while not self._stop_flush:
            time.sleep(self.flush_interval)
            self.flush()