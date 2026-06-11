# frame_receiver.py
# Threaded CAN receiver that puts incoming messages into a queue

import can
import time
import threading
from queue import Queue
from typing import Any, Optional

try:
    from . import bms_config
except ImportError:
    # Fallback when running as main module
    import bms_config

class FrameReceiver:
    def __init__(self, queue: Queue) -> None:
        self.queue = queue                                  # thread-safe queue for messages
        self.bus: Any = None                            # Any: can stubs unavailable to Pyre
        self.running: bool = False
        self.thread: Optional[threading.Thread] = None

    def start(self):
        # Create the CAN bus interface
        try:
            print(
                f"[RECEIVER] Opening {bms_config.CAN_INTERFACE} at "
                f"{bms_config.CAN_BITRATE}/{bms_config.CAN_DBITRATE} bps "
                f"(SP {bms_config.CAN_SAMPLE_POINT:.3%}/{bms_config.CAN_DSAMPLE_POINT:.3%})..."
            )
            self.bus = can.interface.Bus(channel=bms_config.CAN_INTERFACE,
                                         interface=bms_config.CAN_BUSTYPE,
                                         bitrate=bms_config.CAN_BITRATE,
                                         fd=bms_config.CAN_FD)
            mode = "CAN-FD" if bms_config.CAN_FD else "classical CAN"
            print(
                f"[RECEIVER] Bus initialized ({mode}, "
                f"{bms_config.CAN_BITRATE}/{bms_config.CAN_DBITRATE} bps)"
            )
                
        except Exception as e:
            print(f"[RECEIVER] ERROR: Failed to initialize bus: {e}")
            raise
        
        self.running = True
        thread = threading.Thread(target=self._receive_loop, daemon=True)
        self.thread = thread
        thread.start()

    def stop(self):
        self.running = False
        thread = self.thread
        if thread is not None:
            thread.join(timeout=1.0)                        # narrowed: not Optional here
        if self.bus is not None:
            self.bus.shutdown()
            self.bus = None

    def _receive_loop(self):
        print("[RECEIVER] Starting CAN-FD listener on", bms_config.CAN_INTERFACE)
        while self.running:
            try:
                assert self.bus is not None, "bus not initialised"
                msg = self.bus.recv(0.01)                   # timeout 10 ms
                if msg is not None:
                    self.queue.put(msg)
            except Exception as e:
                print(f"[RECEIVER] Error: {type(e).__name__}: {e}")
                time.sleep(0.1)


if __name__ == "__main__":
    """Test frame receiver directly."""
    from queue import Queue
    print("=" * 60)
    print("FRAME RECEIVER TEST - Listening for CAN frames for 30 seconds")
    print("=" * 60)
    
    q = Queue()
    receiver = FrameReceiver(q)
    
    try:
        receiver.start()
        print("[TEST] Receiver started. Waiting for frames...")
        
        import time
        for i in range(30):  # Wait 30 seconds
            time.sleep(1)
            count = q.qsize()
            if count > 0:
                print(f"[TEST] ✓ Received {count} frame(s) so far")
        
        receiver.stop()
        total = q.qsize()
        print(f"[TEST] Complete. Total frames received: {total}")
        
    except Exception as e:
        print(f"[TEST] ERROR: {e}")
        import traceback
        traceback.print_exc()
    finally:
        receiver.stop()
