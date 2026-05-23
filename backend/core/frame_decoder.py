# frame_decoder.py
# Decodes raw CAN frames using the DBC file

import cantools
import time
from . import bms_config

class FrameDecoder:
    def __init__(self, dbc_file='BMS_CANFD.dbc'):
        self.db = cantools.database.load_file(dbc_file)
        self.last_frame_time: float = 0.0

    def decode(self, msg):
        """Decode a CAN message, return a dict of signals (or None if unknown)."""
        self.last_frame_time = time.time()
        try:
            decoded = self.db.decode_message(msg.arbitration_id, msg.data)
            print(f"[DECODE] OK: ID=0x{msg.arbitration_id:03X} -> {decoded}")
            return decoded
        except KeyError:
            # Unknown message ID
            print(f"[DECODE] FAIL: ID=0x{msg.arbitration_id:03X} NOT IN DBC (available: {[hex(m.frame_id) for m in self.db.messages]})")
            return None
        except cantools.database.errors.DecodeError as e:
            print(f"[DECODE] FAIL: DecodeError ID=0x{msg.arbitration_id:03X}: {e}")
            print(f"         Data length: {len(msg.data)} bytes, Data: {msg.data.hex()}")
            return None
        except Exception as e:
            print(f"[DECODE] FAIL: {type(e).__name__} for ID=0x{msg.arbitration_id:03X}: {e}")
            return None

    def watchdog_expired(self, now, timeout_ms):
        """Return True if no frame received within timeout_ms."""
        return (now - self.last_frame_time) * 1000 > timeout_ms