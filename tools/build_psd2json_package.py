#!/usr/bin/env python3
"""Validate a PSD2JSON JSON+PNG archive and build a normalized ZIP artifact."""
from __future__ import annotations

import argparse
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


def flatten_layers(layers: object, output: list, parents: list[str] | None = None, audit: dict | None = None) -> None:
    if not isinstance(layers, list):
        raise ValueError("PSD2JSON layers must be an array")
    parents = parents or []
    audit = audit if audit is not None else {"emptyLayers": []}
    for layer in layers:
        if isinstance(layer, dict) and layer.get("visible") is False:
            continue
        if not isinstance(layer, dict) or not isinstance(layer.get("name"), str):
            raise ValueError("PSD2JSON contains invalid layer metadata")
        if (not isinstance(layer.get("index"), int) or layer["index"] < 0 or
                not isinstance(layer.get("set"), bool)):
            raise ValueError(f"PSD2JSON layer metadata is invalid: {layer.get('name')}")
        if layer["set"]:
            mode = str(layer.get("blendMode", "")).lower()
            if mode not in ("normal", "pass through", "pass-through", "passthrough"):
                raise ValueError(f"Unsupported group blend mode on {layer['name']}: {mode}")
            flatten_layers(layer.get("layers"), output, parents + [layer["name"]], audit)
            continue
        if layer.get("empty") is True:
            audit["emptyLayers"].append({"name": layer["name"], "index": layer["index"],
                                          "hierarchy": parents + [layer["name"]]})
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
        output.append({
            "name": layer["name"], "index": layer["index"],
            "path": safe_path(layer.get("path")),
            "bounds": {"x": left, "y": top, "width": right-left, "height": bottom-top},
            "hierarchy": parents + [layer["name"]],
            "role": classify_layer_role(layer["name"]),
            "links": [],
            "linksStatus": "not-provided-by-psd2json",
        })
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



def png_alpha_stats(data: bytes, name: str) -> dict:
    """Return exact alpha counts for non-interlaced 8-bit RGBA PNGs."""
    offset = 8
    width = height = color_type = bit_depth = interlace = None
    compressed = bytearray()
    while offset < len(data):
        length = struct.unpack(">I", data[offset:offset + 4])[0]
        kind = data[offset + 4:offset + 8]
        chunk = data[offset + 8:offset + 8 + length]
        if kind == b"IHDR":
            width, height = struct.unpack(">II", chunk[:8])
            bit_depth, color_type, interlace = chunk[8], chunk[9], chunk[12]
        elif kind == b"IDAT":
            compressed.extend(chunk)
        elif kind == b"IEND":
            break
        offset += length + 12
    if color_type != 6 or bit_depth != 8 or interlace != 0:
        return {"available": False, "reason": "requires non-interlaced 8-bit RGBA PNG"}

    stride = width * 4
    expected = height * (stride + 1)
    try:
        decoder = zlib.decompressobj()
        raw = decoder.decompress(bytes(compressed), expected + 1)
    except zlib.error as error:
        raise ValueError(f"PNG image data cannot be decompressed: {name}") from error
    if len(raw) > expected or decoder.unconsumed_tail:
        raise ValueError(f"PNG decompressed data exceeds expected scanline size: {name}")
    if not decoder.eof or decoder.unused_data:
        raise ValueError(f"PNG image data stream is truncated or has trailing data: {name}")
    if len(raw) != expected:
        raise ValueError(f"PNG decoded pixel data has an invalid length: {name}")

    previous = bytearray(stride)
    cursor = 0
    transparent = translucent = opaque = 0
    min_alpha = 255
    max_alpha = 0

    def paeth(a, b, c):
        p = a + b - c
        pa, pb, pc = abs(p-a), abs(p-b), abs(p-c)
        return a if pa <= pb and pa <= pc else (b if pb <= pc else c)

    for _ in range(height):
        filt = raw[cursor]
        cursor += 1
        scan = bytearray(raw[cursor:cursor + stride])
        cursor += stride
        if filt > 4:
            raise ValueError(f"PNG uses an invalid scanline filter: {name}")
        for i in range(stride):
            left = scan[i-4] if i >= 4 else 0
            above = previous[i]
            upper_left = previous[i-4] if i >= 4 else 0
            predictor = (0 if filt == 0 else left if filt == 1 else above if filt == 2
                         else (left + above)//2 if filt == 3 else paeth(left, above, upper_left))
            scan[i] = (scan[i] + predictor) & 255
        for alpha in scan[3::4]:
            if alpha == 0:
                transparent += 1
            elif alpha == 255:
                opaque += 1
            else:
                translucent += 1
            min_alpha = min(min_alpha, alpha)
            max_alpha = max(max_alpha, alpha)
        previous = scan

    return {"totalPixels": width * height, "transparentPixels": transparent,
            "translucentPixels": translucent, "opaquePixels": opaque,
            "minAlpha": min_alpha, "maxAlpha": max_alpha}


def classify_layer_role(name: str) -> str:
    tokens = set(re.sub(r"[^a-z0-9]+", " ", name.lower()).split())
    if tokens & {"background", "bg"}: return "background"
    if tokens & {"button", "btn"}: return "button"
    if tokens & {"text", "title", "label", "total", "win", "number", "digit"}: return "text"
    if tokens & {"icon", "logo", "symbol"}: return "icon"
    if tokens & {"glow", "shine", "spark", "light", "ray", "effect", "star"}: return "effect"
    return "unclassified"


def load_source_receipt(path: Path) -> dict:
    try:
        receipt = json.loads(Path(path).read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError, UnicodeDecodeError) as error:
        raise ValueError(f"Original PSD source receipt is unreadable: {error}") from error
    if not isinstance(receipt, dict) or receipt.get("headerOnly") is not True:
        raise ValueError("Original PSD source receipt is invalid")
    name = receipt.get("sourceFileName")
    digest = receipt.get("sha256")
    size = receipt.get("byteSize")
    canvas = receipt.get("canvas")
    if name != "total.psd":
        raise ValueError("Original PSD source receipt filename mismatch")
    if not isinstance(digest, str) or not re.fullmatch(r"[0-9a-f]{64}", digest):
        raise ValueError("Original PSD source receipt SHA-256 is invalid")
    if isinstance(size, bool) or not isinstance(size, int) or size < 26:
        raise ValueError("Original PSD source receipt byte size is invalid")
    if (not isinstance(canvas, dict) or
            isinstance(canvas.get("width"), bool) or not isinstance(canvas.get("width"), int) or
            isinstance(canvas.get("height"), bool) or not isinstance(canvas.get("height"), int) or
            canvas["width"] < 1 or canvas["height"] < 1):
        raise ValueError("Original PSD source receipt canvas is invalid")
    if receipt.get("format") != "PSD" or receipt.get("version") != 1:
        raise ValueError("The approved total.psd must be a version-1 PSD, not a PSB")
    if isinstance(receipt.get("channels"), bool) or not isinstance(receipt.get("channels"), int) or not 1 <= receipt["channels"] <= 56:
        raise ValueError("Original PSD source receipt channel count is invalid")
    if receipt.get("depth") not in (1, 8, 16, 32):
        raise ValueError("Original PSD source receipt bit depth is invalid")
    if receipt.get("colorMode") not in (0, 1, 2, 3, 4, 7, 8, 9):
        raise ValueError("Original PSD source receipt color mode is invalid")
    if receipt["canvas"]["width"] > 30_000 or receipt["canvas"]["height"] > 30_000:
        raise ValueError("Original PSD source receipt exceeds the PSD canvas limit")
    return receipt


def parse_canvas(value: str) -> tuple[int, int]:
    try:
        width_text, height_text = value.lower().split("x", 1)
        width, height = int(width_text), int(height_text)
    except (ValueError, AttributeError) as error:
        raise argparse.ArgumentTypeError("Canvas must use WIDTHxHEIGHT") from error
    if width < 1 or height < 1:
        raise argparse.ArgumentTypeError("Canvas dimensions must be positive")
    return width, height


def validate_and_build(source: Path, output: Path, expected_source_name: str | None = None, expected_canvas: tuple[int, int] | None = None, source_manifest_path: Path | None = None) -> dict:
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
        if expected_source_name is not None:
            export_name = str(metadata.get("name") or "").replace("\\", "/").rsplit("/", 1)[-1]
            allowed_names = {expected_source_name, Path(expected_source_name).stem}
            if export_name not in allowed_names:
                raise ValueError(
                    f"PSD2JSON source filename mismatch: expected {expected_source_name}, got {metadata.get('name')}"
                )
        if expected_canvas is not None and (width, height) != tuple(expected_canvas):
            raise ValueError(
                f"PSD2JSON canvas mismatch: expected {expected_canvas[0]}x{expected_canvas[1]}, got {width}x{height}"
            )
        source_receipt = load_source_receipt(source_manifest_path) if source_manifest_path else None
        if source_receipt is not None:
            if expected_source_name is None or expected_canvas is None:
                raise ValueError("Source receipt requires explicit expected source name and canvas")
            receipt_canvas = source_receipt["canvas"]
            if expected_source_name is not None and source_receipt["sourceFileName"] != expected_source_name:
                raise ValueError("Original PSD source receipt filename mismatch")
            if expected_canvas is not None and (receipt_canvas["width"], receipt_canvas["height"]) != tuple(expected_canvas):
                raise ValueError("Original PSD source receipt canvas mismatch")
            if metadata.get("name") not in (source_receipt["sourceFileName"], Path(source_receipt["sourceFileName"]).stem):
                raise ValueError("PSD2JSON export source filename does not match the original PSD receipt")
            if (width, height) != (receipt_canvas["width"], receipt_canvas["height"]):
                raise ValueError("PSD2JSON export canvas does not match the original PSD receipt")
            if "source_manifest.json" in indexed:
                raise ValueError("PSD2JSON export already contains a reserved source_manifest.json")
        if not isinstance(metadata.get("options"), dict) or metadata["options"].get("flattenOpacity") is not True:
            raise ValueError("Re-export from PSD2JSON with flattenOpacity=true")
        layers = []
        audit = {"emptyLayers": []}
        flatten_layers(metadata.get("layers"), layers, audit=audit)
        if not layers:
            raise ValueError("PSD2JSON contains no non-empty visible raster layers")
        for item in layers:
            path = item["path"]
            if path not in indexed:
                raise ValueError(f"PSD2JSON referenced PNG is missing: {path}")
            data = archive.read(indexed[path])
            png_width, png_height = png_dimensions(data, path)
            expected_width = round(item["bounds"]["width"])
            expected_height = round(item["bounds"]["height"])
            if abs(png_width - expected_width) > 1 or abs(png_height - expected_height) > 1:
                raise ValueError(f"PSD2JSON bounds do not match PNG dimensions for {item['name']}: {path}")
            item["alphaStats"] = png_alpha_stats(data, path)
        by_name = {}
        for item in layers:
            by_name.setdefault(item["name"], []).append(item["index"])
        duplicate_names = [
            {"name": name, "indices": sorted(indices)}
            for name, indices in sorted(by_name.items()) if len(indices) > 1
        ]
        bounds_overlaps = []
        for position, first in enumerate(layers):
            a = first["bounds"]
            for second in layers[position + 1:]:
                b = second["bounds"]
                overlap_width = max(0, min(a["x"] + a["width"], b["x"] + b["width"]) - max(a["x"], b["x"]))
                overlap_height = max(0, min(a["y"] + a["height"], b["y"] + b["height"]) - max(a["y"], b["y"]))
                area = overlap_width * overlap_height
                if area > 0:
                    bounds_overlaps.append({
                        "first": {"name": first["name"], "index": first["index"]},
                        "second": {"name": second["name"], "index": second["index"]},
                        "intersectionArea": area,
                        "basis": "layer-bounds-only",
                    })
        manifest = {
            "source": metadata.get("name") or json_name,
            "format": "PSD2JSON",
            "compositionVerified": False,
            "canvas": {"width": width, "height": height},
            "layerCount": len(layers),
            "layers": layers,
            "audit": {
                "emptyLayers": audit["emptyLayers"],
                "duplicateNames": duplicate_names,
                "boundsOverlaps": bounds_overlaps,
            },
        }
        if source_receipt is not None:
            manifest["source"] = source_receipt["sourceFileName"]
            manifest["sourceProvenance"] = {
                "sourceFileName": source_receipt["sourceFileName"],
                "sourceSha256": source_receipt["sha256"],
                "sourceByteSize": source_receipt["byteSize"],
                "format": source_receipt["format"],
                "version": source_receipt["version"],
                "channels": source_receipt["channels"],
                "depth": source_receipt["depth"],
                "colorMode": source_receipt["colorMode"],
                "canvas": source_receipt["canvas"],
                "headerOnly": True,
                "exportBinding": "filename-and-canvas-only",
                "exportBytesBoundToSourceSha256": False,
            }
        output.parent.mkdir(parents=True, exist_ok=True)
        with zipfile.ZipFile(output, "w", compression=zipfile.ZIP_DEFLATED) as result:
            for name in sorted(indexed):
                result.writestr(name, archive.read(indexed[name]))
            if source_receipt is not None:
                result.writestr("source_manifest.json",
                                json.dumps(source_receipt, ensure_ascii=False, indent=2) + "\n")
            result.writestr("layers_manifest.json",
                            json.dumps(manifest, ensure_ascii=False, indent=2) + "\n")
        report = {"layers": len(layers), "files": len(indexed), "canvas": [width, height]}
        if source_receipt is not None:
            report["sourceFileName"] = source_receipt["sourceFileName"]
            report["sourceSha256"] = source_receipt["sha256"]
            report["exportBinding"] = "filename-and-canvas-only"
            report["exportBytesBoundToSourceSha256"] = False
        return report


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("input", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--expected-source-name")
    parser.add_argument("--expected-canvas", type=parse_canvas)
    parser.add_argument("--source-manifest", type=Path)
    args = parser.parse_args()
    try:
        report = validate_and_build(
            args.input, args.output, expected_source_name=args.expected_source_name,
            expected_canvas=args.expected_canvas, source_manifest_path=args.source_manifest,
        )
    except (ValueError, OSError, zipfile.BadZipFile, json.JSONDecodeError, UnicodeDecodeError) as error:
        print(f"PSD2JSON validation failed: {error}", file=sys.stderr)
        return 1
    print(json.dumps(report))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
