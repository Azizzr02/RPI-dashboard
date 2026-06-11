"""
BMS WebSocket Handler - Real-time telemetry streaming
"""

from fastapi import WebSocket, APIRouter, WebSocketDisconnect
import asyncio
import json
import logging
import time
from typing import List, Set
from queue import Queue

from backend.core import bms_config

logger = logging.getLogger(__name__)
router = APIRouter()

class WebSocketManager:
    """Manages WebSocket connections and broadcasts."""

    def __init__(self):
        self.active_connections: Set[WebSocket] = set()
        self.frame_queue: Queue = Queue()
        self.background_task = None
        self.receiver = None

    async def connect(self, websocket: WebSocket):
        """Accept and track a new WebSocket connection."""
        await websocket.accept()
        self.active_connections.add(websocket)
        logger.info(f"✓ Client connected. Total: {len(self.active_connections)}")

    async def disconnect(self, websocket: WebSocket):
        """Remove a disconnected client."""
        self.active_connections.discard(websocket)
        logger.info(f"✗ Client disconnected. Total: {len(self.active_connections)}")

    async def broadcast(self, message: dict):
        """Broadcast message to all connected clients."""
        disconnected = set()
        for connection in self.active_connections:
            try:
                await connection.send_json(message)
            except Exception as e:
                logger.error(f"Error broadcasting to client: {e}")
                disconnected.add(connection)

        # Clean up disconnected clients
        for connection in disconnected:
            await self.disconnect(connection)

    async def send_personal(self, websocket: WebSocket, message: dict):
        """Send message to specific client."""
        try:
            await websocket.send_json(message)
        except Exception as e:
            logger.error(f"Error sending personal message: {e}")
            await self.disconnect(websocket)

    def cleanup(self):
        """Cleanup resources."""
        self.active_connections.clear()
        logger.info("WebSocket manager cleaned up")


# Global WebSocket manager
websocket_manager = WebSocketManager()


@router.websocket("/ws")
async def websocket_endpoint(websocket: WebSocket):
    """
    WebSocket endpoint for real-time telemetry streaming.
    
    Receives:
    - Start/stop listening commands
    
    Sends:
    - temperature_update
    - frame_received
    - system_alert
    - connection_status
    """
    await websocket_manager.connect(websocket)
    heartbeat_task = None
    
    try:
        # Send connection confirmation
        await websocket_manager.send_personal(
            websocket,
            {
                "type": "connected",
                "message": "WebSocket connection established",
                "timestamp": asyncio.get_event_loop().time()
            }
        )
        
        # Start heartbeat to keep connection alive
        async def heartbeat():
            """Send periodic heartbeat to keep connection alive."""
            try:
                while True:
                    await asyncio.sleep(30)
                    await websocket_manager.send_personal(
                        websocket,
                        {"type": "heartbeat", "timestamp": asyncio.get_event_loop().time()}
                    )
            except Exception as e:
                logger.debug(f"Heartbeat error: {e}")
        
        heartbeat_task = asyncio.create_task(heartbeat())
        
        while True:
            try:
                # Receive client messages (with timeout to prevent hanging)
                data = await asyncio.wait_for(websocket.receive_text(), timeout=60)
                message = json.loads(data)
                
                logger.debug(f"WebSocket message received: {message}")
                
                # Handle different message types
                if message.get("type") == "ping":
                    await websocket_manager.send_personal(
                        websocket,
                        {"type": "pong", "timestamp": asyncio.get_event_loop().time()}
                    )
                
                elif message.get("type") == "subscribe":
                    # Client subscribed to updates
                    await websocket_manager.send_personal(
                        websocket,
                        {
                            "type": "subscription_confirmed",
                            "channels": message.get("channels", ["telemetry", "frames", "alerts"]),
                            "timestamp": asyncio.get_event_loop().time()
                        }
                    )
            
            except asyncio.TimeoutError:
                # Timeout waiting for message - connection still alive, continue
                logger.debug("WebSocket receive timeout (normal, connection still active)")
                continue
                
    except WebSocketDisconnect:
        logger.info("WebSocket client disconnected normally")
        await websocket_manager.disconnect(websocket)
    except Exception as e:
        logger.error(f"WebSocket error: {e}", exc_info=True)
        await websocket_manager.disconnect(websocket)
    finally:
        # Cancel heartbeat task
        if heartbeat_task:
            heartbeat_task.cancel()
            try:
                await heartbeat_task
            except asyncio.CancelledError:
                pass


async def broadcast_telemetry_update(temperature: float, health_status: str, 
                                     temp_rate: float, cell_delta: float,
                                     sensor_status: str = "Online"):
    """Broadcast telemetry update to all connected clients."""
    message = {
        "type": "temperature_update",
        "data": {
            "timestamp": time.time(),
            "temperature": temperature,
            "health_status": health_status,
            "temp_rate": temp_rate,
            "cell_delta": cell_delta,
            "sensor_status": sensor_status
        }
    }
    await websocket_manager.broadcast(message)


async def broadcast_frame_received(can_id: int, dlc: int, data: str, decoded: dict = None,
                                   timestamp: float = None, is_fd: bool = None, direction: str = "rx"):
    """Broadcast CAN frame to all connected clients."""
    frame_timestamp = timestamp or time.time()
    received_at = time.time()
    message = {
        "type": "frame_received",
        "data": {
            "uid": f"{direction}-{frame_timestamp:.6f}-{can_id}-{dlc}-{data}",
            "timestamp": frame_timestamp,
            "received_at": received_at,
            "latency_ms": max(0.0, (received_at - frame_timestamp) * 1000),
            "can_id": can_id,
            "dlc": dlc,
            "data": data,
            "is_fd": bms_config.CAN_FD if is_fd is None else is_fd,
            "direction": direction,
            "decoded_signals": decoded or {}
        }
    }
    await websocket_manager.broadcast(message)


async def broadcast_alert(severity: str, message: str, event_type: str):
    """Broadcast alert to all connected clients."""
    msg = {
        "type": "system_alert",
        "data": {
            "severity": severity,
            "message": message,
            "event_type": event_type
        }
    }
    await websocket_manager.broadcast(msg)


async def broadcast_connection_status(connected: bool, interface: str):
    """Broadcast connection status."""
    message = {
        "type": "connection_status",
        "data": {
            "connected": connected,
            "interface": interface
        }
    }
    await websocket_manager.broadcast(message)


def _pick(decoded: dict, *names, default=None):
    """Return the first matching signal from decoded data, case-insensitively."""
    if not decoded:
        return default
    lower_map = {str(key).lower(): value for key, value in decoded.items()}
    for name in names:
        if name in decoded:
            return decoded[name]
        value = lower_map.get(str(name).lower())
        if value is not None:
            return value
    return default


async def stream_real_can_frames():
    """Read real CAN frames, decode/log them, and broadcast them to dashboard clients."""
    from backend.core.frame_receiver import FrameReceiver
    from backend.core.frame_decoder import FrameDecoder
    from backend.database import BMSDatabase

    queue = websocket_manager.frame_queue
    receiver = FrameReceiver(queue)
    decoder = FrameDecoder()
    db = BMSDatabase()
    db_queue = asyncio.Queue(maxsize=5000)
    db_task = None
    websocket_manager.receiver = receiver

    async def write_database_records():
        while True:
            item = await db_queue.get()
            try:
                if item is None:
                    return
                can_id, dlc, data_bytes, is_fd_value, decoded_signals, telemetry_values = item
                await asyncio.to_thread(
                    db.log_can_frame,
                    can_id=can_id,
                    dlc=dlc,
                    data=data_bytes,
                    is_fd=is_fd_value,
                    decoded_signals=decoded_signals,
                )
                if telemetry_values is not None:
                    await asyncio.to_thread(db.log_telemetry, *telemetry_values)
            except Exception as exc:
                logger.error(f"Database writer failed: {exc}", exc_info=True)
            finally:
                db_queue.task_done()

    try:
        print("[STREAM] Attempting to start CAN receiver...")
        receiver.start()
        db_task = asyncio.create_task(write_database_records())
        print("[STREAM] ✓ CAN receiver started successfully")
        await broadcast_connection_status(True, bms_config.CAN_INTERFACE)
        logger.info("Real CAN receiver started for WebSocket/API streaming")

        while True:
            msg = await asyncio.to_thread(queue.get)
            timestamp = getattr(msg, "timestamp", None) or time.time()
            payload_hex = bytes(msg.data).hex(" ").upper()
            decoded = decoder.decode(msg) or {}
            is_fd = getattr(msg, "is_fd", bms_config.CAN_FD)

            telemetry = None
            temperature = _pick(decoded, "temperature", "Temperature", "temp", "Temp")
            if temperature is not None:
                health_status = str(_pick(decoded, "health_status", "Health_Status", "HealthStatus", "health", default="Normal"))
                temp_rate = float(_pick(decoded, "temp_rate", "Temp_Rate", "TempRate", "temperature_rate", default=0) or 0)
                cell_delta = float(_pick(decoded, "cell_delta", "Cell_Delta", "CellDelta", "cell_imbalance", default=0) or 0)
                sensor_status = str(_pick(decoded, "sensor_status", "Sensor_Status", "SensorStatus", default="OK"))
                telemetry = (float(temperature), health_status, temp_rate, cell_delta, sensor_status)

            await broadcast_frame_received(
                can_id=msg.arbitration_id,
                dlc=msg.dlc,
                data=payload_hex,
                decoded=decoded,
                timestamp=timestamp,
                is_fd=is_fd
            )
            if telemetry is not None:
                await broadcast_telemetry_update(*telemetry)

            try:
                db_queue.put_nowait((
                    msg.arbitration_id,
                    msg.dlc,
                    bytes(msg.data),
                    is_fd,
                    decoded,
                    telemetry,
                ))
            except asyncio.QueueFull:
                logger.warning("Database writer queue full; dropped CAN frame log record")

    except asyncio.CancelledError:
        logger.info("CAN streaming task cancelled")
        raise
    except Exception as e:
        logger.error(f"Real CAN streaming failed: {e}", exc_info=True)
        await broadcast_connection_status(False, bms_config.CAN_INTERFACE)
    finally:
        try:
            receiver.stop()
        finally:
            if db_task is not None:
                try:
                    db_queue.put_nowait(None)
                    await asyncio.wait_for(db_task, timeout=2.0)
                except (asyncio.QueueFull, asyncio.TimeoutError):
                    db_task.cancel()
                except asyncio.CancelledError:
                    db_task.cancel()
                    raise
            db.close()


async def start_background_tasks():
    """Start background tasks on app startup."""
    logger.info("Starting background tasks...")
    try:
        if websocket_manager.background_task is None:
            print("[START] Creating background task for CAN receiver...")
            websocket_manager.background_task = asyncio.create_task(stream_real_can_frames())
            print("[START] Background task created, waiting for receiver to initialize...")
            # Give receiver time to start
            await asyncio.sleep(1.0)
            print("[START] ✓ Background task initialized")
        logger.info("✓ Background tasks started")
    except Exception as e:
        print(f"[ERROR] Failed to start background tasks: {e}")
        import traceback
        traceback.print_exc()
        logger.error(f"Failed to start background tasks: {e}", exc_info=True)
        raise

