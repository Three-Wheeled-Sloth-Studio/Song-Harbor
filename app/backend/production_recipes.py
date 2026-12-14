"""Declarative production recipe catalog. No executable user input."""
import json
import re
import os
import tempfile
from pathlib import Path

BUILTINS = Path(__file__).resolve().parent / "recipes"
CAPABILITIES = frozenset(["inventory","reference_mix","restoration_research","deshimmer","integrity_check","channel_split","musical_analysis","production_plan","render_master","approve_master","maestro_prepare","approve_video","maestro_render","video_finish"])
MAX_BYTES = 65536
IDENT = re.compile(r"[a-z][a-z0-9_-]{0,63}")

def validate(value):
    if not isinstance(value, dict) or set(value) != {"schema_version", "id", "revision", "name", "stages"}:
        raise ValueError("Invalid recipe fields")
    if type(value["schema_version"]) is not int or value["schema_version"] != 1:
        raise ValueError("Unsupported recipe schema")
    if not isinstance(value["id"], str) or not IDENT.fullmatch(value["id"]):
        raise ValueError("Invalid recipe ID")
    if type(value["revision"]) is not int or not 1 <= value["revision"] <= 1000000:
        raise ValueError("Invalid revision")
    if not isinstance(value["name"], str) or not 1 <= len(value["name"].strip()) <= 120:
        raise ValueError("Invalid recipe name")
    stages = value["stages"]
    if not isinstance(stages, list) or not 1 <= len(stages) <= 64:
        raise ValueError("Expected 1-64 stages")
    seen = set()
    for stage in stages:
        if not isinstance(stage, dict) or set(stage) != {"id", "capability", "approval", "enabled"}:
            raise ValueError("Invalid stage fields")
        if not isinstance(stage["id"], str) or not IDENT.fullmatch(stage["id"]) or stage["id"] in seen:
            raise ValueError("Invalid or duplicate stage ID")
        seen.add(stage["id"])
        if not isinstance(stage["capability"], str) or stage["capability"] not in CAPABILITIES:
            raise ValueError("Unknown capability")
        if stage["approval"] not in ("automatic", "manual", "exception") or type(stage["enabled"]) is not bool:
            raise ValueError("Invalid stage policy")
    if not any(s["enabled"] for s in stages):
        raise ValueError("Recipe must have an enabled stage")
    return value

def decode(raw):
    if len(raw) > MAX_BYTES:
        raise ValueError("Recipe exceeds 64 KiB")
    try:
        return validate(json.loads(raw))
    except (UnicodeError, json.JSONDecodeError, RecursionError) as exc:
        raise ValueError("Invalid recipe JSON") from exc

def catalog(root):
    entries, errors = [], []
    for origin, folder in (("builtin", BUILTINS), ("custom", root / "production_recipes")):
        for path in sorted(folder.glob("*.json")):
            try:
                entries.append({"origin": origin, "recipe": decode(path.read_bytes())})
            except (ValueError, OSError) as exc:
                errors.append({"file": path.name, "message": str(exc)})
    return {"recipes": entries, "errors": errors}

def install(root, raw):
    recipe = decode(raw)
    if any(row["recipe"]["id"] == recipe["id"] for row in catalog(root)["recipes"] if row["origin"] == "builtin"):
        raise ValueError("Built-in recipe ID is reserved; use a different ID for a custom copy")
    folder = root / "production_recipes"
    folder.mkdir(parents=True, exist_ok=True)
    target = folder / (recipe["id"] + "-" + str(recipe["revision"]) + ".json")
    # Exclusive publish, never overwrite an existing revision.
    fd, temp = tempfile.mkstemp(dir=folder, suffix=".tmp")
    try:
        with os.fdopen(fd, "wb") as stream:
            stream.write(json.dumps(recipe, indent=2).encode("utf-8"))
        try:
            os.link(temp, target)
        except FileExistsError as exc:
            raise ValueError("Recipe revision already exists; increment revision") from exc
    finally:
        Path(temp).unlink(missing_ok=True)
    return recipe
