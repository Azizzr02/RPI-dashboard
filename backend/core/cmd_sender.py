# cmd_sender.py
# Provides functions to send control commands to the BMS node

import can
from . import bms_config

class CmdSender:
    def __init__(self, channel=bms_config.CAN_INTERFACE, bustype=bms_config.CAN_BUSTYPE):
        """Initialize the command sender with a CAN bus connection."""
        try:
            print(
                f"[CMDSENDER] Opening {channel} at "
                f"{bms_config.CAN_BITRATE}/{bms_config.CAN_DBITRATE} bps..."
            )
            self.bus = can.interface.Bus(channel=channel,
                                        interface=bustype,
                                        bitrate=bms_config.CAN_BITRATE,
                                        fd=bms_config.CAN_FD)
            mode = "CAN-FD" if bms_config.CAN_FD else "classical CAN"
            print(f"[CMDSENDER] Bus initialized ({mode}, {bms_config.CAN_BITRATE}/{bms_config.CAN_DBITRATE} bps)")
                
        except Exception as e:
            print(f"[CMDSENDER] ERROR: Failed to initialize bus: {e}")
            raise

    def _send(self, can_id, data, dlc=None, is_fd=None):
        """Helper method to send a CAN message."""
        if is_fd is None:
            is_fd = bms_config.CAN_FD
        msg = can.Message(arbitration_id=can_id,
                          data=data,
                          is_extended_id=False,
                          is_fd=is_fd,
                          dlc=dlc if dlc is not None else len(data))
        self.bus.send(msg)

    def send_reset(self):
        """Send reset command (ID 0x101, DLC 0)."""
        self._send(bms_config.CMD_RESET_ID, [], dlc=0)

    def send_fault_inject(self):
        """Send fault injection command (ID 0x102, DLC 0)."""
        self._send(bms_config.CMD_FAULT_INJECT_ID, [], dlc=0)

    def send_tx_control(self, enable):
        """Enable or disable telemetry transmission (ID 0x103, DLC 1)."""
        data = [1 if enable else 0]
        self._send(bms_config.CMD_TX_CONTROL_ID, data, dlc=1)

    def send_thresholds(self, warning_degC, critical_degC):
        """Set new temperature thresholds (ID 0x106, DLC 6)."""
        # Convert physical values to raw (factor 0.1, offset 0)
        warn_raw = int(warning_degC * 10)
        crit_raw = int(critical_degC * 10)
        data = [
            warn_raw & 0xFF,
            (warn_raw >> 8) & 0xFF,
            crit_raw & 0xFF,
            (crit_raw >> 8) & 0xFF,
            0, 0   # reserved bytes
        ]
        self._send(bms_config.CMD_THRESHOLDS_ID, data, dlc=6)

    def send_sleep(self):
        """Send sleep command (ID 0x107, DLC 0)."""
        self._send(bms_config.CMD_SLEEP_ID, [], dlc=0)

    def send_ack_fault(self, fault_code):
        """Acknowledge a fault (ID 0x108, DLC 1)."""
        data = [fault_code & 0xFF]
        self._send(bms_config.CMD_ACK_FAULT_ID, data, dlc=1)

    def shutdown(self):
        """Close the CAN bus connection."""
        self.bus.shutdown()