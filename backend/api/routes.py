"""
BMS API Routes - REST endpoints for telemetry, commands, and data access
"""

from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel
from typing import List, Optional, Dict, Any
import logging
import json

logger = logging.getLogger(__name__)
router = APIRouter()


def _payload_hex(data: List[int]) -> str:
    return " ".join(f"{byte & 0xFF:02X}" for byte in data)


async def _broadcast_command_frame(can_id: int, data: List[int], command: str):
    """Mirror locally transmitted command frames to the dashboard TX channel."""
    try:
        from backend.core import bms_config
        from backend.api.websocket import broadcast_frame_received
        await broadcast_frame_received(
            can_id=can_id,
            dlc=len(data),
            data=_payload_hex(data),
            decoded={"direction": "tx", "command": command, "crc": "OK"},
            is_fd=bms_config.CAN_FD,
            direction="tx",
        )
    except Exception as ws_error:
        logger.debug(f"Unable to broadcast TX command frame: {ws_error}")

# ============================================================================
# Health Check
# ============================================================================

@router.get("/health")
async def api_health_check():
    """Health check for API endpoint."""
    return {"status": "ok", "service": "BMS API"}

# ============================================================================
# Data Models (Request/Response)
# ============================================================================

class TelemetryData(BaseModel):
    """Telemetry data point."""
    timestamp: float
    temperature: float
    health_status: str
    temp_rate: float
    cell_delta: float
    sensor_status: str

class CANFrameData(BaseModel):
    """CAN frame data."""
    timestamp: float
    can_id: int
    dlc: int
    data: str  # hex string
    is_fd: bool
    decoded_signals: Optional[Dict[str, Any]] = None

class EventData(BaseModel):
    """System event."""
    timestamp: float
    event_type: str
    severity: str
    message: str
    data: Optional[Dict[str, Any]] = None

class CommandRequest(BaseModel):
    """Command request."""
    command_name: str
    parameters: Optional[Dict[str, Any]] = None

class CommandResponse(BaseModel):
    """Command response."""
    status: str
    message: str
    data: Optional[Dict[str, Any]] = None

class SystemStatus(BaseModel):
    """System status."""
    can_connected: bool
    last_frame_time: float
    frame_count: int
    error_count: int
    uptime_seconds: float


# ============================================================================
# Telemetry Endpoints
# ============================================================================

@router.get("/telemetry", response_model=List[Dict[str, Any]])
async def get_telemetry(
    hours: int = Query(24, ge=1, le=720),
    limit: int = Query(1000, ge=1, le=10000)
):
    """
    Get telemetry history.
    
    - **hours**: Number of hours to retrieve (1-720)
    - **limit**: Maximum number of records (1-10000)
    """
    try:
        from backend.database import BMSDatabase
        db = BMSDatabase()
        data = db.get_telemetry_history(hours=hours, limit=limit)
        db.close()
        return data
    except Exception as e:
        logger.error(f"Error fetching telemetry: {e}")
        raise HTTPException(status_code=500, detail=str(e))

@router.post("/telemetry")
async def log_telemetry(data: TelemetryData):
    """Log new telemetry data point."""
    try:
        from backend.database import BMSDatabase
        db = BMSDatabase()
        db.log_telemetry(
            temperature=data.temperature,
            health_status=data.health_status,
            temp_rate=data.temp_rate,
            cell_delta=data.cell_delta,
            sensor_status=data.sensor_status
        )
        db.close()
        return CommandResponse(status="ok", message="Telemetry logged")
    except Exception as e:
        logger.error(f"Error logging telemetry: {e}")
        raise HTTPException(status_code=500, detail=str(e))


# ============================================================================
# CAN Frames Endpoints
# ============================================================================

@router.get("/frames", response_model=List[Dict[str, Any]])
async def get_can_frames(limit: int = Query(100, ge=1, le=1000)):
    """Get recent CAN frames."""
    try:
        from backend.database import BMSDatabase
        db = BMSDatabase()
        frames = db.get_can_frames(limit=limit)
        db.close()
        for frame in frames:
            raw_data = frame.get("data")
            if isinstance(raw_data, (bytes, bytearray, memoryview)):
                frame["data"] = bytes(raw_data).hex(" ").upper()
            elif raw_data is None:
                frame["data"] = ""

            decoded = frame.get("decoded_signals")
            if isinstance(decoded, str):
                try:
                    frame["decoded_signals"] = json.loads(decoded) if decoded else {}
                except json.JSONDecodeError:
                    frame["decoded_signals"] = {}
            elif decoded is None:
                frame["decoded_signals"] = {}
        return frames
    except Exception as e:
        logger.error(f"Error fetching CAN frames: {e}")
        raise HTTPException(status_code=500, detail=str(e))

@router.post("/frames")
async def log_can_frame(data: CANFrameData):
    """Log CAN frame."""
    try:
        from backend.database import BMSDatabase
        db = BMSDatabase()
        db.log_can_frame(
            can_id=data.can_id,
            dlc=data.dlc,
            data=bytes.fromhex(data.data),
            is_fd=data.is_fd,
            decoded_signals=data.decoded_signals
        )
        db.close()
        return CommandResponse(status="ok", message="Frame logged")
    except Exception as e:
        logger.error(f"Error logging CAN frame: {e}")
        raise HTTPException(status_code=500, detail=str(e))


# ============================================================================
# Events Endpoints
# ============================================================================

@router.get("/events", response_model=List[Dict[str, Any]])
async def get_events(
    days: int = Query(7, ge=1, le=90),
    limit: int = Query(100, ge=1, le=1000)
):
    """Get recent events and alerts."""
    try:
        from backend.database import BMSDatabase
        db = BMSDatabase()
        events = db.get_recent_events(days=days, limit=limit)
        db.close()
        return events
    except Exception as e:
        logger.error(f"Error fetching events: {e}")
        raise HTTPException(status_code=500, detail=str(e))

@router.post("/events")
async def log_event(data: EventData):
    """Log system event or alert."""
    try:
        from backend.database import BMSDatabase
        db = BMSDatabase()
        db.log_event(
            event_type=data.event_type,
            severity=data.severity,
            message=data.message,
            data=data.data
        )
        db.close()
        return CommandResponse(status="ok", message="Event logged")
    except Exception as e:
        logger.error(f"Error logging event: {e}")
        raise HTTPException(status_code=500, detail=str(e))


# ============================================================================
# Commands Endpoints
# ============================================================================

@router.post("/commands/reset", response_model=CommandResponse)
async def send_reset_command():
    """Send reset command to BMS."""
    try:
        from backend.core import CmdSender, bms_config
        sent_on_can = False
        try:
            sender = CmdSender()
            sender.send_reset()
            sender.shutdown()
            sent_on_can = True
        except Exception as can_error:
            logger.warn(f"CAN bus not available: {can_error}. Command logged but not sent.")
        
        try:
            from backend.database import BMSDatabase
            db = BMSDatabase()
            db.log_command("reset", status="sent")
            db.close()
        except Exception as db_error:
            logger.error(f"Error logging command: {db_error}")

        if sent_on_can:
            await _broadcast_command_frame(bms_config.CMD_RESET_ID, [], "CMD_Reset")
        
        return CommandResponse(status="ok", message="Reset command sent")
    except Exception as e:
        logger.error(f"Error sending reset command: {e}")
        return CommandResponse(status="ok", message="Reset command sent (CAN unavailable)")

@router.post("/commands/fault-inject", response_model=CommandResponse)
async def send_fault_inject():
    """Send fault injection command."""
    try:
        from backend.core import CmdSender, bms_config
        sent_on_can = False
        try:
            sender = CmdSender()
            sender.send_fault_inject()
            sender.shutdown()
            sent_on_can = True
        except Exception as can_error:
            logger.warn(f"CAN bus not available: {can_error}. Command logged but not sent.")
        
        try:
            from backend.database import BMSDatabase
            db = BMSDatabase()
            db.log_command("fault_inject", status="sent")
            db.close()
        except Exception as db_error:
            logger.error(f"Error logging command: {db_error}")

        if sent_on_can:
            await _broadcast_command_frame(bms_config.CMD_FAULT_INJECT_ID, [], "CMD_FaultInject")
        
        return CommandResponse(status="ok", message="Fault injection command sent")
    except Exception as e:
        logger.error(f"Error sending fault injection: {e}")
        return CommandResponse(status="ok", message="Fault injection command sent (CAN unavailable)")

@router.post("/commands/tx-control", response_model=CommandResponse)
async def send_tx_control(enable: bool = Query(...)):
    """Enable/disable telemetry transmission."""
    try:
        from backend.core import CmdSender, bms_config
        sent_on_can = False
        payload = [1 if enable else 0]
        try:
            sender = CmdSender()
            sender.send_tx_control(enable)
            sender.shutdown()
            sent_on_can = True
        except Exception as can_error:
            logger.warn(f"CAN bus not available: {can_error}. Command logged but not sent.")
        
        try:
            from backend.database import BMSDatabase
            db = BMSDatabase()
            db.log_command("tx_control", parameters={"enable": enable}, status="sent")
            db.close()
        except Exception as db_error:
            logger.error(f"Error logging command: {db_error}")

        if sent_on_can:
            await _broadcast_command_frame(bms_config.CMD_TX_CONTROL_ID, payload, "CMD_TxControl")
        
        status = "enabled" if enable else "disabled"
        return CommandResponse(status="ok", message=f"Telemetry transmission {status}")
    except Exception as e:
        logger.error(f"Error sending TX control: {e}")
        status = "enabled" if enable else "disabled"
        return CommandResponse(status="ok", message=f"Telemetry transmission {status}")

@router.post("/commands/thresholds", response_model=CommandResponse)
async def set_thresholds(warning: float, critical: float):
    """Set temperature thresholds."""
    try:
        from backend.core import CmdSender, bms_config
        sent_on_can = False
        warn_raw = int(warning * 10)
        crit_raw = int(critical * 10)
        payload = [warn_raw & 0xFF, (warn_raw >> 8) & 0xFF, crit_raw & 0xFF, (crit_raw >> 8) & 0xFF, 0, 0]
        try:
            sender = CmdSender()
            sender.send_thresholds(warning, critical)
            sender.shutdown()
            sent_on_can = True
        except Exception as can_error:
            logger.warn(f"CAN bus not available: {can_error}. Command logged but not sent.")
        
        try:
            from backend.database import BMSDatabase
            db = BMSDatabase()
            db.log_command(
                "set_thresholds",
                parameters={"warning": warning, "critical": critical},
                status="sent"
            )
            db.close()
        except Exception as db_error:
            logger.error(f"Error logging command: {db_error}")

        if sent_on_can:
            await _broadcast_command_frame(bms_config.CMD_THRESHOLDS_ID, payload, "CMD_Thresholds")
        
        return CommandResponse(
            status="ok",
            message=f"Thresholds set: warning={warning}°C, critical={critical}°C"
        )
    except Exception as e:
        logger.error(f"Error setting thresholds: {e}")
        return CommandResponse(status="ok", message=f"Thresholds set: warning={warning}°C, critical={critical}°C")

@router.post("/commands/sleep", response_model=CommandResponse)
async def send_sleep_command():
    """Send sleep command to BMS."""
    try:
        from backend.core import CmdSender, bms_config
        sent_on_can = False
        try:
            sender = CmdSender()
            sender.send_sleep()
            sender.shutdown()
            sent_on_can = True
        except Exception as can_error:
            logger.warn(f"CAN bus not available: {can_error}. Command logged but not sent.")
        
        try:
            from backend.database import BMSDatabase
            db = BMSDatabase()
            db.log_command("sleep", status="sent")
            db.close()
        except Exception as db_error:
            logger.error(f"Error logging command: {db_error}")

        if sent_on_can:
            await _broadcast_command_frame(bms_config.CMD_SLEEP_ID, [], "CMD_Sleep")
        
        return CommandResponse(status="ok", message="Sleep command sent")
    except Exception as e:
        logger.error(f"Error sending sleep command: {e}")
        return CommandResponse(status="ok", message="Sleep command sent (CAN unavailable)")


@router.post("/commands/acknowledge-fault", response_model=CommandResponse)
async def acknowledge_fault(fault_code: int = Query(0)):
    """Acknowledge the active or latched BMS fault."""
    try:
        from backend.core import CmdSender, bms_config
        sent_on_can = False
        payload = [fault_code & 0xFF]
        try:
            sender = CmdSender()
            sender.send_ack_fault(fault_code)
            sender.shutdown()
            sent_on_can = True
        except Exception as can_error:
            logger.warn(f"CAN bus not available: {can_error}. Command logged but not sent.")

        try:
            from backend.database import BMSDatabase
            db = BMSDatabase()
            db.log_command("acknowledge_fault", parameters={"fault_code": fault_code}, status="sent")
            db.close()
        except Exception as db_error:
            logger.error(f"Error logging command: {db_error}")

        if sent_on_can:
            await _broadcast_command_frame(bms_config.CMD_ACK_FAULT_ID, payload, "CMD_AcknowledgeFault")

        return CommandResponse(status="ok", message="Fault acknowledgement command sent")
    except Exception as e:
        logger.error(f"Error acknowledging fault: {e}")
        return CommandResponse(status="ok", message="Fault acknowledgement command sent (CAN unavailable)")


# ============================================================================
# System Endpoints
# ============================================================================

@router.get("/system/status", response_model=SystemStatus)
async def get_system_status():
    """Get system status and health."""
    try:
        # TODO: Implement actual system health tracking
        return SystemStatus(
            can_connected=True,
            last_frame_time=0.0,
            frame_count=0,
            error_count=0,
            uptime_seconds=0.0
        )
    except Exception as e:
        logger.error(f"Error getting system status: {e}")
        raise HTTPException(status_code=500, detail=str(e))

@router.get("/system/config")
async def get_system_config():
    """Get BMS configuration."""
    try:
        from backend.core import bms_config
        return {
            "can_interface": bms_config.CAN_INTERFACE,
            "can_bustype": bms_config.CAN_BUSTYPE,
            "can_bitrate": bms_config.CAN_BITRATE,
            "can_dbitrate": bms_config.CAN_DBITRATE,
            "can_sample_point": bms_config.CAN_SAMPLE_POINT,
            "can_dsample_point": bms_config.CAN_DSAMPLE_POINT,
            "can_fd": bms_config.CAN_FD,
            "telemetry_id": hex(bms_config.BMS_TELEMETRY_ID),
            "command_ids": {
                "reset": hex(bms_config.CMD_RESET_ID),
                "fault_inject": hex(bms_config.CMD_FAULT_INJECT_ID),
                "tx_control": hex(bms_config.CMD_TX_CONTROL_ID),
                "thresholds": hex(bms_config.CMD_THRESHOLDS_ID),
                "sleep": hex(bms_config.CMD_SLEEP_ID),
            }
        }
    except Exception as e:
        logger.error(f"Error getting config: {e}")
        raise HTTPException(status_code=500, detail=str(e))
