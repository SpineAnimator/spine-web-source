#!/usr/bin/env python3
"""Verify only the PSD/PSB header and SHA-256 of the exact approved source.

This deliberately does not parse PSD layers, render pixels, or replace the
user-specified Photoshop JSX exporter.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import struct
import sys
from pathlib import Path

HEADER_BYTES = 26
PSD_MAX_DIMENSION = 30_000
PSB_MAX_DIMENSION = 300_000
VALID_DEPTHS = {1, 8, 16, 32}
VALID_COLOR_MODES = {0, 1, 2, 3, 4, 7, 8, 9}


def inspect_psd_source(
    source: Path,
    expected_name: str | None = None,
    expected_canvas: tuple[int, int] | None = None,
) -> dict:
    source = Path(source)
    if not source.is_file():
        raise ValueError("Source PSD file is missing")
    size = source.stat().st_size
    if size < HEADER_BYTES:
        raise ValueError("Source PSD header is truncated")

    with source.open("rb") as stream:
        header = stream.read(HEADER_BYTES)
    if len(header) != HEADER_BYTES:
        raise ValueError("Source PSD header is truncated")
    if header[:4] != b"8BPS":
        raise ValueError("Source PSD signature is invalid")

    version = struct.unpack(">H", header[4:6])[0]
    if version not in (1, 2):
        raise ValueError(f"Source PSD version is unsupported: {version}")
    if header[6:12] != b"\x00" * 6:
        raise ValueError("Source PSD reserved header bytes must be zero")

    channels, height, width, depth, color_mode = struct.unpack(">HIIHH", header[12:26])
    max_dimension = PSD_MAX_DIMENSION if version == 1 else PSB_MAX_DIMENSION
    if (channels < 1 or channels > 56 or width < 1 or height < 1 or
            width > max_dimension or height > max_dimension):
        raise ValueError("Source PSD header dimensions or channel count are invalid")
    if depth not in VALID_DEPTHS:
        raise ValueError(f"Source PSD bit depth is unsupported: {depth}")
    if color_mode not in VALID_COLOR_MODES:
        raise ValueError(f"Source PSD color mode is unsupported: {color_mode}")

    if expected_name is not None and source.name != expected_name:
        raise ValueError(
            f"Source PSD filename mismatch: expected {expected_name}, got {source.name}"
        )
    if expected_canvas is not None and (width, height) != tuple(expected_canvas):
        raise ValueError(
            f"Source PSD canvas mismatch: expected {expected_canvas[0]}x{expected_canvas[1]}, "
            f"got {width}x{height}"
        )

    digest = hashlib.sha256()
    with source.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)

    return {
        "sourceFileName": source.name,
        "byteSize": size,
        "sha256": digest.hexdigest(),
        "format": "PSD" if version == 1 else "PSB",
        "version": version,
        "channels": channels,
        "canvas": {"width": width, "height": height},
        "depth": depth,
        "colorMode": color_mode,
        "headerOnly": True,
    }


def parse_canvas(value: str) -> tuple[int, int]:
    try:
        width_text, height_text = value.lower().split("x", 1)
        width, height = int(width_text), int(height_text)
    except (ValueError, AttributeError) as error:
        raise argparse.ArgumentTypeError("Canvas must use WIDTHxHEIGHT") from error
    if width < 1 or height < 1:
        raise argparse.ArgumentTypeError("Canvas dimensions must be positive")
    return width, height


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("input", type=Path)
    parser.add_argument("output_manifest", type=Path)
    parser.add_argument("--expected-name", required=True)
    parser.add_argument("--expected-canvas", type=parse_canvas, required=True)
    args = parser.parse_args()
    try:
        receipt = inspect_psd_source(
            args.input, expected_name=args.expected_name,
            expected_canvas=args.expected_canvas,
        )
        args.output_manifest.parent.mkdir(parents=True, exist_ok=True)
        args.output_manifest.write_text(
            json.dumps(receipt, ensure_ascii=False, indent=2) + "\n",
            encoding="utf-8",
        )
    except (ValueError, OSError) as error:
        print(f"PSD source verification failed: {error}", file=sys.stderr)
        return 1
    print(json.dumps({
        "sourceFileName": receipt["sourceFileName"],
        "sourceSha256": receipt["sha256"],
        "canvas": receipt["canvas"],
        "byteSize": receipt["byteSize"],
    }))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
