#!/usr/bin/env python3
"""
Thin windowed Windows executable launcher for KÜPÜR.
Compiled with PyInstaller (--onefile --noconsole --icon public/icons/kupur.ico) into KUPUR.exe.
Starts the native pywebview desktop app using the project's .venv Python with zero console window.
"""

from __future__ import annotations

import os
import subprocess
import sys
from pathlib import Path


def _app_root() -> Path:
    if getattr(sys, "frozen", False):
        return Path(sys.executable).resolve().parent
    return Path(__file__).resolve().parent


def main() -> int:
    root = _app_root()
    script = root / "desktop_app.py"
    if not script.exists():
        # Also check parent if executable sits inside dist/
        if (root.parent / "desktop_app.py").exists():
            root = root.parent
            script = root / "desktop_app.py"

    pythonw = root / ".venv" / "Scripts" / "pythonw.exe"
    python_exe = pythonw if pythonw.exists() else (root / ".venv" / "Scripts" / "python.exe")
    if not python_exe.exists():
        python_exe = Path("pythonw.exe")

    env = os.environ.copy()
    env["PYTHONUTF8"] = "1"
    env["PYTHONIOENCODING"] = "utf-8"

    creationflags = 0x08000000 if os.name == "nt" else 0  # CREATE_NO_WINDOW
    subprocess.Popen(
        [str(python_exe), "-X", "utf8", str(script)],
        cwd=str(root),
        env=env,
        creationflags=creationflags,
        close_fds=True,
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
