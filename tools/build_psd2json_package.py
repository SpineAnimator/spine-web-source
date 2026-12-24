#!/usr/bin/env python3
"""Validate a PSD2JSON JSON+PNG archive and build a normalized ZIP artifact."""
from __future__ import annotations

import argparse
import hashlib
import json
import math
import re
import stat
import struct
import sys
import zipfile
import zlib
from pathlib import PurePosixPath
from urllib.parse import unquote
from pathlib import Path

MAX_ARCHIVE_BYTES = 200 * 1024 * 1024
MAX_EXPANDED_BYTES = 200 * 1024 * 1024
MAX_FILE_BYTES = 180 * 1024 * 1024
MAX_PIXELS = 25_000_000
MAX_LAYERS = 250
MAX_FILES = 300


def safe_path(value: object) -> str:
    if not isinstance(value, str) or not value.strip():
        raise ValueError("PSD2JSON layer has no PNG path")
    decoded = unquote(value)
    path = PurePosixPath(decoded)
    if (decoded.startswith("/") or "\\" in decoded or
            re.match(r"^[a-zA-Z][a-zA-Z0-9+.-]*:", decoded) or
            any(part in ("", ".", "..") for part in decoded.split("/")) or
            path.is_absolute() or path.suffix.lower() != ".png"):
        raise ValueError(f"PSD2JSON contains unsafe PNG path: {value}")
    return decoded


def flatten_layers(layers: object, output: list, parents: list[str] | None = None) -> None:
    if not isinstance(layers, list):
        raise ValueError("PSD2JSON layers must be an array")
    parents = parents or []
    for layer in layers:
        if not isinstance(layer, dict) or not isinstance(layer.get("name"), str):
            raise ValueError("PSD2JSON contains invalid layer metadata")
        if (not isinstance(layer.get("index"), int) or layer["index"] < 0 or
                not isinstance(layer.get("set"), bool)):
            raise ValueError(f"PSD2JSON layer metadata is invalid: {layer.get('name')}")
        if layer["set"]:
            mode = str(layer.get("blendMode", "")).lower()
            if mode not in ("normal", "pass through", "pass-through", "passthrough"):
                raise ValueError(f"Unsupported group blend mode on {layer['name']}: {mode}")
            flatten_layers(layer.get("layers"), output, parents + [layer["name"]])
            continue
        if layer.get("empty") is True:
            continue
        if layer.get("empty") is not False:
            raise ValueError(f"PSD2JSON layer has invalid empty-state metadata: {layer['name']}")
        bounds = layer.get("bounds")
        if not isinstance(bounds, list) or len(bounds) != 4:
            raise ValueError(f"PSD2JSON layer is missing bounds: {layer['name']}")
        try:
            left, top, right, bottom = [float(value) for value in bounds]
        except (TypeError, ValueError):
            raise ValueError(f"PSD2JSON layer has invalid bounds: {layer['name']}")
        if (not all(math.isfinite(v) for v in (left, top, right, bottom)) or
                right <= left or bottom <= top):
            raise ValueError(f"PSD2JSON layer has invalid bounds: {layer['name']}")
        mode = str(layer.get("blendMode", "")).lower()
        if mode != "normal":
            raise ValueError(f"Unsupported layer blend mode on {layer['name']}: {mode}")
        item = {
            "name": layer["name"], "index": layer["index"],
            "path": safe_path(layer.get("path")),
            "bounds": {"x": left, "y": top, "width": right-left, "height": bottom-top},
            "hierarchy": parents + [layer["name"]],
        }
        alpha_stats = layer.get("alphaStats")
        if alpha_stats is not None:
            if not isinstance(alpha_stats, dict):
                raise ValueError(f"PSD2JSON alpha statistics are invalid: {layer['name']}")
            item["alphaStats"] = alpha_stats
        output.append(item)
        if len(output) > MAX_LAYERS:
            raise ValueError(f"PSD2JSON package exceeds {MAX_LAYERS} non-empty layers")


def png_dimensions(data: bytes, name: str) -> tuple[int, int]:
    signature = b"\x89PNG\r\n\x1a\n"
    if len(data) < 8 or data[:8] != signature:
        raise ValueError(f"Layer asset is not a valid PNG: {name}")
    offset = 8
    width = height = None
    saw_idat = False
    saw_iend = False
    while offset < len(data):
        if offset + 12 > len(data):
            raise ValueError(f"PNG chunk is truncated: {name}")
        length = struct.unpack(">I", data[offset:offset + 4])[0]
        kind_start = offset + 4
        data_start = offset + 8
        data_end = data_start + length
        chunk_end = data_end + 4
        if data_end < data_start or chunk_end > len(data):
            raise ValueError(f"PNG chunk is truncated: {name}")
        kind = data[kind_start:data_start]
        chunk_data = data[data_start:data_end]
        expected_crc = struct.unpack(">I", data[data_end:chunk_end])[0]
        actual_crc = zlib.crc32(kind + chunk_data) & 0xffffffff
        if actual_crc != expected_crc:
            raise ValueError(f"PNG chunk checksum failed: {name}")
        if offset == 8 and (kind != b"IHDR" or length != 13):
            raise ValueError(f"PNG IHDR header is invalid: {name}")
        if kind == b"IHDR":
            if width is not None or length != 13:
                raise ValueError(f"PNG IHDR header is invalid: {name}")
            width, height = struct.unpack(">II", chunk_data[:8])
            bit_depth, color_type, compression, filtering, interlace = chunk_data[8:]
            valid_depths = {0: (1, 2, 4, 8, 16), 2: (8, 16), 3: (1, 2, 4, 8),
                            4: (8, 16), 6: (8, 16)}
            if (bit_depth not in valid_depths.get(color_type, ()) or
                    compression != 0 or filtering != 0 or interlace not in (0, 1)):
                raise ValueError(f"PNG IHDR parameters are invalid: {name}")
        elif kind == b"IDAT":
            if saw_iend:
                raise ValueError(f"PNG has IDAT after IEND: {name}")
            saw_idat = True
        elif kind == b"IEND":
            if length != 0 or not saw_idat or saw_iend:
                raise ValueError(f"PNG IEND chunk is invalid: {name}")
            saw_iend = True
            if chunk_end != len(data):
                raise ValueError(f"PNG has trailing data after IEND: {name}")
            break
        elif kind and 65 <= kind[0] <= 90:
            raise ValueError(f"PNG contains an unsupported critical chunk: {name}")
        offset = chunk_end
    if width is None or height is None or not saw_idat or not saw_iend:
        raise ValueError(f"PNG is incomplete: {name}")
    if not width or not height or width * height > MAX_PIXELS:
        raise ValueError(f"PNG dimensions are invalid: {name}")
    return width, height


def validate_and_build(source: Path, output: Path) -> dict:
    if source.stat().st_size > MAX_ARCHIVE_BYTES:
        raise ValueError("Input archive exceeds 200 MB")
    with zipfile.ZipFile(source) as archive:
        infos = archive.infolist()
        if not infos or len(infos) > MAX_FILES:
            raise ValueError(f"Archive must contain between 1 and {MAX_FILES} files")
        total = 0
        indexed = {}
        for info in infos:
            name = info.filename
            if info.is_dir():
                continue
            path = PurePosixPath(name)
            mode = (info.external_attr >> 16) & 0xFFFF
            if (path.is_absolute() or "\\" in name or
                    any(part in ("", ".", "..") for part in name.split("/")) or
                    stat.S_ISLNK(mode)):
                raise ValueError(f"Archive contains unsafe file path: {name}")
            if name in indexed:
                raise ValueError(f"Archive contains duplicate file path: {name}")
            if info.file_size > MAX_FILE_BYTES:
                raise ValueError(f"Archive contains oversized file: {name}")
            total += info.file_size
            if total > MAX_EXPANDED_BYTES:
                raise ValueError("Expanded archive exceeds 200 MB")
            indexed[name] = info
        json_names = [name for name in indexed if name.lower().endswith(".json")]
        if len(json_names) != 1:
            raise ValueError("Archive must contain exactly one PSD2JSON JSON file")
        json_name = json_names[0]
        metadata = json.loads(archive.read(indexed[json_name]).decode("utf-8-sig"))
        if not isinstance(metadata, dict) or not isinstance(metadata.get("size"), list) or len(metadata["size"]) != 2:
            raise ValueError("Selected JSON is not a PSD2JSON document")
        width, height = metadata["size"]
        if (not isinstance(width, int) or not isinstance(height, int) or
                width < 1 or height < 1 or width * height > MAX_PIXELS):
            raise ValueError("PSD2JSON canvas dimensions are invalid or exceed 25 megapixels")
        if not isinstance(metadata.get("options"), dict) or metadata["options"].get("flattenOpacity") is not True:
            raise ValueError("Re-export from PSD2JSON with flattenOpacity=true")
        layers = []
        flatten_layers(metadata.get("layers"), layers)
        if not layers:
            raise ValueError("PSD2JSON contains no non-empty visible raster layers")
        asset_data = {}
        for item in layers:
            path = item["path"]
            if path not in indexed:
                raise ValueError(f"PSD2JSON referenced PNG is missing: {path}")
            data = archive.read(indexed[path])
            asset_data[path] = data
            png_width, png_height = png_dimensions(data, path)
            expected_width = round(item["bounds"]["width"])
            expected_height = round(item["bounds"]["height"])
            if abs(png_width - expected_width) > 1 or abs(png_height - expected_height) > 1:
                raise ValueError(f"PSD2JSON bounds do not match PNG dimensions for {item['name']}: {path}")
        overlaps = []
        for left_index, left in enumerate(layers):
            lb = left["bounds"]
            for right in layers[left_index + 1:]:
                rb = right["bounds"]
                x1 = max(lb["x"], rb["x"])
                y1 = max(lb["y"], rb["y"])
                x2 = min(lb["x"] + lb["width"], rb["x"] + rb["width"])
                y2 = min(lb["y"] + lb["height"], rb["y"] + rb["height"])
                if x2 > x1 and y2 > y1:
                    overlaps.append({
                        "indices": [left["index"], right["index"]],
                        "names": [left["name"], right["name"]],
                        "intersection": {"x": x1, "y": y1, "width": x2 - x1, "height": y2 - y1},
                    })

        hashes = {}
        for item in layers:
            digest = hashlib.sha256(asset_data[item["path"]]).hexdigest()
            hashes.setdefault(digest, []).append(item)
        duplicate_assets = [
            {"sha256": digest, "indices": [item["index"] for item in items],
             "names": [item["name"] for item in items]}
            for digest, items in hashes.items() if len(items) > 1
        ]

        manifest = {
            "source": metadata.get("name") or json_name,
            "format": "PSD2JSON",
            "compositionVerified": False,
            "canvas": {"width": width, "height": height},
            "layerCount": len(layers),
            "layers": layers,
            "analysis": {
                "overlapMethod": "axis-aligned layer bounds; transparent interior is not analyzed",
                "overlaps": overlaps,
                "duplicateAssets": duplicate_assets,
            },
        }
        output.parent.mkdir(parents=True, exist_ok=True)
        with zipfile.ZipFile(output, "w", compression=zipfile.ZIP_DEFLATED) as result:
            for name in sorted(indexed):
                result.writestr(name, archive.read(indexed[name]))
            result.writestr("layers_manifest.json",
                            json.dumps(manifest, ensure_ascii=False, indent=2) + "\n")
        return {"layers": len(layers), "files": len(indexed), "canvas": [width, height]}


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("input", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    try:
        report = validate_and_build(args.input, args.output)
    except (ValueError, OSError, zipfile.BadZipFile, json.JSONDecodeError, UnicodeDecodeError) as error:
        print(f"PSD2JSON validation failed: {error}", file=sys.stderr)
        return 1
    print(json.dumps(report))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
