import asyncio
import ctypes
import logging
import os

from .app import run

logging.basicConfig(level="INFO", format="%(asctime)s %(levelname)s %(name)s: %(message)s")
if os.name == "nt":
    ctypes.windll.kernel32.SetThreadExecutionState(0x80000001)                  # motor çalıştıkça Windows boşta diye uyumasın
try:
    asyncio.run(run())
except KeyboardInterrupt:
    pass
