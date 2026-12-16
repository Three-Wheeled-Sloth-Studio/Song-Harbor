"""Optional Deshimmer dependency handshake, without processing project audio.

Use a configured Python executable from a separately installed environment.
This does not execute project files or import Gradio. A successful handshake
does not establish that the external processor's parameters or output schema
are compatible; those require a pinned upstream version and an audio fixture.
"""
from __future__ import annotations
import json
import os
import subprocess
import tempfile
from pathlib import Path


class DeshimmerUnavailable(RuntimeError):
    pass


PROBE = (
    "import importlib, json, sys; "
    "m=importlib.import_module('deshimmer.api'); "
    "fn=getattr(m, 'process_audio', None); "
    "print(json.dumps({'available': callable(fn), "
    "'module': str(getattr(m,'__file__','')), "
    "'python': sys.version.split()[0]}))"
)


def app_root() -> Path:
    return Path(os.environ.get("SONG_HARBOR_HOME", str(Path(__file__).resolve().parents[2]))).resolve()

def settings_file(root=None):
    return (root or app_root()) / "config" / "deshimmer.json"

def configured_python(root=None):
    try:
        value = json.loads(settings_file(root).read_text(encoding="utf-8")).get("python", "")
        return value if isinstance(value,str) else ""
    except (OSError,ValueError,AttributeError):
        return ""

def discovery_candidates(root=None):
    root = root or app_root()
    # Search neighboring application roots, including Tools, with no drive assumptions.
    bases = [root.parent, root.parent / "Tools", root / "tools"]
    if os.name == "nt":
        for letter in "CDEFGHIJKLMNOPQRSTUVWXYZ":
            drive = Path(letter + ":/")
            if drive.is_dir():
                bases.extend([drive / "Apps", drive / "Apps" / "Tools"])
    relative = Path(".venv") / ("Scripts/python.exe" if os.name == "nt" else "bin/python")
    for base in bases:
        for name in ("deshimmer","Deshimmer"):
            yield base / name / relative

def normalize_python(value):
    path = Path(value.strip().strip('"')).expanduser()
    if not path.is_absolute():
        raise DeshimmerUnavailable("Select an absolute path to the Deshimmer Python executable")
    if not path.is_file():
        raise DeshimmerUnavailable("Configured Deshimmer Python executable does not exist")
    if path.name.lower() not in ("python.exe","python","python3","python3.exe"):
        raise DeshimmerUnavailable("Select the Deshimmer environment's Python executable")
    # Preserve the virtual environment entry point (especially symlinked Unix venvs).
    return str(path.absolute())

def resolve_python(python_executable: str | None = None) -> str:
    configured = python_executable or configured_python() or os.environ.get("SONG_HARBOR_DESHIMMER_PYTHON")
    if configured:
        return normalize_python(configured)
    for path in discovery_candidates():
        if path.is_file():
            return normalize_python(str(path))
    raise DeshimmerUnavailable("Deshimmer not configured. Open Settings > Components > Deshimmer to browse and verify its Python environment.")

def status():
    configured = configured_python()
    try:
        resolved = resolve_python()
        return {"configured_path":configured,"resolved_path":resolved,"message":"Executable found; verify to check API compatibility"}
    except DeshimmerUnavailable as exc:
        return {"configured_path":configured,"resolved_path":None,"message":str(exc)}

def detect():
    candidates = [os.environ.get("SONG_HARBOR_DESHIMMER_PYTHON",""), *(str(p) for p in discovery_candidates())]
    for value in candidates:
        if value:
            try:
                return {"path":normalize_python(value)}
            except DeshimmerUnavailable:
                continue
    return {"path":None}

def save(path):
    verified = probe(normalize_python(path))
    target = settings_file()
    target.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(mode="w",encoding="utf-8",dir=target.parent,suffix=".tmp",delete=False) as f:
        json.dump({"python":verified["configured_python"]},f,indent=2)
        temp = Path(f.name)
    try:
        os.replace(temp,target)
    finally:
        temp.unlink(missing_ok=True)
    return {**status(),"verified":True,"module":verified["module"]}

def browse():
    if os.name != "nt":
        raise DeshimmerUnavailable("Native executable picker requires Windows; enter the path manually")
    import tkinter
    from tkinter import filedialog
    window = tkinter.Tk()
    window.withdraw()
    window.attributes("-topmost",True)
    try:
        return filedialog.askopenfilename(title="Select Deshimmer environment Python",filetypes=[("Python","python.exe"),("Executables","*.exe")]) or None
    finally:
        window.destroy()

def probe(python_executable: str | None = None, timeout_seconds: int = 90) -> dict:
    """Optional full health check; not invoked when starting each cleanup job."""
    executable = resolve_python(python_executable)
    if not 1 <= timeout_seconds <= 180:
        raise DeshimmerUnavailable("Invalid Deshimmer probe timeout")
    try:
        outcome = subprocess.run(
            [str(executable), "-c", PROBE],
            capture_output=True, text=True, shell=False, timeout=timeout_seconds,
            check=False,
        )
    except (OSError, subprocess.TimeoutExpired) as exc:
        raise DeshimmerUnavailable("Deshimmer environment probe failed or timed out") from exc
    if outcome.returncode:
        raise DeshimmerUnavailable(
            "Deshimmer API cannot be imported in configured Python environment: "
            + outcome.stderr[-500:]
        )
    try:
        value = json.loads(outcome.stdout.strip().splitlines()[-1])
    except (ValueError, TypeError, IndexError) as exc:
        raise DeshimmerUnavailable("Deshimmer probe returned invalid JSON") from exc
    if not isinstance(value, dict) or value.get("available") is not True:
        raise DeshimmerUnavailable("deshimmer.api.process_audio is not callable")
    module = value.get("module")
    if not isinstance(module, str) or not module:
        raise DeshimmerUnavailable("Deshimmer module provenance unavailable")
    return {
        "available": True, "module": module,
        "python": str(value.get("python", "")),
        "configured_python": str(executable),
    }
