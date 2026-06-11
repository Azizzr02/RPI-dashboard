# bms_config.py
# Central configuration for the BMS supervisor

# CAN interface - CAN-FD over SocketCAN
CAN_INTERFACE = 'can0'           # Use 'vcan0' for virtual CAN-FD testing
CAN_BUSTYPE = 'socketcan'
CAN_BITRATE = 500000             # 500 kbit/s arbitration phase
CAN_DBITRATE = 2000000           # 2 Mbit/s data phase
CAN_SAMPLE_POINT = 0.65625       # 65.625%
CAN_DSAMPLE_POINT = 0.6875       # 68.75%
CAN_FD = True                    # Enable CAN-FD frame format

# CAN message IDs (from DBC)
BMS_TELEMETRY_ID = 0x100
CMD_RESET_ID = 0x101
CMD_FAULT_INJECT_ID = 0x102
CMD_TX_CONTROL_ID = 0x103
CMD_THRESHOLDS_ID = 0x106
CMD_SLEEP_ID = 0x107
CMD_ACK_FAULT_ID = 0x108
FAULT_SNAPSHOT_ID = 0x109

# Logging
LOG_FILE = 'logs/bms_data.csv'
LOG_FLUSH_INTERVAL = 10          # seconds

# Watchdog
WATCHDOG_TIMEOUT_MS = 200        # milliseconds without a frame triggers warning
