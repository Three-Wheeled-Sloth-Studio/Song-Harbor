"""Prototype parser for readable, bounded section-scoped spatial production cues.

This compiles human-friendly notation into typed *proposals*; it executes no DSP.
The grammar is intentionally independent of YuE2 / ACE prompting.
"""
from __future__ import annotations

import re
from typing import Any

WIDTHS = {"Narrow", "Moderate", "Wide", "Expansive"}
BIASES = {"Left", "Right", "Center"}
TYPES = ("Guitar Solo", "Pre-Chorus", "Instrumental", "Chorus", "Bridge",
         "Verse", "Intro", "Outro", "End")
CLOCK = r"(?:\d{1,3}:\d{2}(?:\.\d{1,3})?)"
TIME = re.compile(rf"^({CLOCK})-({CLOCK})(?:\s+|$)")
NAME = re.compile(r"^[A-Za-z][A-Za-z0-9_]{0,63}$")

def stamp(value: str) -> float:
    minute, seconds = value.split(":")
    sec = float(seconds)
    if sec >= 60:
        raise ValueError("Invalid seconds in timecode")
    return int(minute) * 60 + sec

def parse_title(text: str) -> dict[str, Any]:
    """Separate free-form title from optional explicit category and legacy numbering."""
    text = text.strip()
    metadata = {}
    if " | category=" in text:
        text, category = text.rsplit(" | category=", 1)
        metadata = {"category": category.strip() or None, "classification_origin": "author"}
    if not text.strip() or len(text)>200:
        raise ValueError("Section title must be 1-200 characters")
    for kind in TYPES:
        match = re.fullmatch(re.escape(kind) + r"(?:\s+(\d{1,2}))?", text)
        if match:
            number = int(match.group(1)) if match.group(1) else None
            if number is not None and (number < 1 or kind == "End"):
                raise ValueError("Invalid section number")
            return {"kind": kind, "number": number, **metadata}
    return {"kind": text, "number": None, **metadata}


def parse_cue(line: str) -> dict[str, Any]:
    if len(line) > 4096 or not line.startswith("[") or not line.endswith("]"):
        raise ValueError("Cues must be bracketed and at most 4096 characters")
    text = line[1:-1].strip()
    span = re.search(rf"(?<!\S)({CLOCK})-({CLOCK})(?:\s+|$)", text)
    if not span:
        raise ValueError("Section cue requires a start-end time range")
    header = parse_title(text[:span.start()].strip())
    start, end = map(stamp, span.groups())
    if start >= end:
        raise ValueError("Section end must be after start")
    text = text[span.end():].strip()
    edits = []
    encountered = set()
    for token in text.split():
        if len(edits) >= 64:
            raise ValueError("Too many processing directives")
        if token.count(":") != 1:
            raise ValueError("Expected Track:Width[-Bias]")
        target, parameter = token.split(":")
        if not NAME.fullmatch(target) or target in encountered:
            raise ValueError("Track references must be unique simple names")
        encountered.add(target)
        choices = parameter.split("-")
        if len(choices) not in (1, 2) or choices[0] not in WIDTHS:
            raise ValueError("Expected Narrow, Moderate, Wide or Expansive")
        bias = choices[1] if len(choices) == 2 else "Center"
        if bias not in BIASES:
            raise ValueError("Expected Left, Center or Right bias")
        edits.append({"track_alias": target, "width": choices[0].lower(),
                      "bias": bias.lower()})
    return {"section": {**header,
                        "start_seconds": start, "end_seconds": end},
            "spatial": edits, "status": "proposal"}

def compile_cues(lines: list[str], known_tracks: set[str] | None = None) -> list[dict[str, Any]]:
    if len(lines) > 256:
        raise ValueError("Too many cues")
    parsed = [parse_cue(line) for line in lines if line.strip()]
    if known_tracks is not None:
        unknown = {item["track_alias"] for cue in parsed for item in cue["spatial"]} - known_tracks
        if unknown:
            raise ValueError("Unknown track alias: " + ", ".join(sorted(unknown)))
    return parsed
