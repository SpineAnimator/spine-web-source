#!/usr/bin/env python3
"""Convert a conservative subset of PSD files to the repository PSD2JSON ZIP contract.

Only visible, normal-blend, unclipped pixel layers in 8-bit RGB PSDs are exported.
Unsupported visible layer kinds fail closed instead of silently losing artwork.
"""
from __future__ import annotations

import argparse
import json
import sys
import zipfile
from pathlib import Path

from psd_tools import PSDImage
from psd_tools.constants import BlendMode, ColorMode

MAX_PIXELS = 25_000_000
MAX_LAYERS = 250


def _blend_name(layer) -> str:
    if layer.blend_mode == BlendMode.NORMAL:
        return "normal"
    if layer.blend_mode == BlendMode.PASS_THROUGH:
        return "pass through"
    return str(layer.blend_mode)


def convert_psd(source: Path, output: Path, expected_source_name: str | None = None,
                expected_canvas: tuple[int, int] | None = None) -> dict:
    if not source.is_file() or source.stat().st_size == 0:
        raise ValueError("Input PSD is missing or empty")
    if source.stat().st_size > 200 * 1024 * 1024:
        raise ValueError("Input PSD exceeds 200 MB")

    if expected_source_name and source.name != expected_source_name:
        raise ValueError(f"Source PSD filename mismatch: expected {expected_source_name}, got {source.name}")

    psd = PSDImage.open(source, max_alloc_bytes=512 * 1024 * 1024)
    width, height = int(psd.width), int(psd.height)
    if expected_canvas and (width, height) != tuple(expected_canvas):
        raise ValueError(f"Source PSD canvas mismatch: expected {expected_canvas[0]}x{expected_canvas[1]}, got {width}x{height}")
    if width < 1 or height < 1 or width * height > MAX_PIXELS:
        raise ValueError("PSD canvas is invalid or exceeds 25 megapixels")
    if psd.color_mode != ColorMode.RGB or psd.depth != 8:
        raise ValueError("Only 8-bit RGB PSD files are supported")

    output.parent.mkdir(parents=True, exist_ok=True)
    files: dict[str, bytes] = {}
    counter = 0

    def walk(container) -> list[dict]:
        nonlocal counter
        result = []
        for layer in container:
            if not layer.is_visible():
                continue
            name = str(layer.name or f"Layer {counter}")
            blend = _blend_name(layer)
            index = counter
            counter += 1
            if layer.is_group():
                if blend not in ("pass through", "normal"):
                    raise ValueError(f"Unsupported group blend mode on {name}: {blend}")
                result.append({
                    "name": name,
                    "index": index,
                    "set": True,
                    "empty": False,
                    "blendMode": blend,
                    "layers": walk(layer),
                })
                continue

            if layer.kind != "pixel":
                raise ValueError(f"Unsupported visible layer kind on {name}: {layer.kind}")
            if blend != "normal":
                raise ValueError(f"Unsupported layer blend mode on {name}: {blend}")
            if getattr(layer, "clipping", False) or layer.has_clip_layers():
                raise ValueError(f"Clipping layers are not supported safely: {name}")

            bounds = tuple(int(v) for v in layer.bbox)
            left, top, right, bottom = bounds
            if right <= left or bottom <= top:
                result.append({
                    "name": name, "index": index, "set": False,
                    "empty": True, "blendMode": "normal",
                })
                continue

            image = layer.composite()
            if image is None:
                raise ValueError(f"Could not render visible pixel layer: {name}")
            image = image.convert("RGBA")
            expected = (right - left, bottom - top)
            if image.size != expected:
                raise ValueError(
                    f"Layer render size mismatch for {name}: "
                    f"{image.size} != {expected}"
                )
            alpha = image.getchannel("A")
            alpha_bbox = alpha.getbbox()
            if alpha_bbox is None:
                result.append({
                    "name": name, "index": index, "set": False,
                    "empty": True, "blendMode": "normal",
                })
                continue
            crop_left, crop_top, crop_right, crop_bottom = alpha_bbox
            cropped = image.crop(alpha_bbox)
            cropped_alpha = cropped.getchannel("A")
            histogram = cropped_alpha.histogram()
            total_pixels = cropped.width * cropped.height
            non_transparent = sum(histogram[1:])
            opaque_pixels = histogram[255]
            alpha_sum = sum(value * count for value, count in enumerate(histogram))
            asset_path = f"images/{index:04d}.png"
            import io
            buffer = io.BytesIO()
            cropped.save(buffer, format="PNG", optimize=True)
            files[asset_path] = buffer.getvalue()
            result.append({
                "name": name,
                "index": index,
                "set": False,
                "empty": False,
                "blendMode": "normal",
                "path": asset_path,
                "bounds": [
                    left + crop_left, top + crop_top,
                    left + crop_right, top + crop_bottom,
                ],
                "alphaStats": {
                    "totalPixels": total_pixels,
                    "nonTransparentPixels": non_transparent,
                    "opaquePixels": opaque_pixels,
                    "minAlpha": next((i for i, count in enumerate(histogram) if count), 0),
                    "maxAlpha": max(i for i, count in enumerate(histogram) if count),
                    "meanAlpha": round(alpha_sum / total_pixels, 3),
                },
            })
            if len(files) > MAX_LAYERS:
                raise ValueError(f"PSD exceeds {MAX_LAYERS} exported pixel layers")
        return result

    layers = walk(psd)
    if not files:
        raise ValueError("PSD contains no visible, non-empty supported pixel layers")

    metadata = {
        "name": source.name,
        "size": [width, height],
        "options": {"flattenOpacity": True},
        "layers": layers,
        "converter": {"name": "psd-tools", "mode": "conservative-pixel-layers"},
    }

    temporary = output.with_suffix(output.suffix + ".tmp")
    try:
        with zipfile.ZipFile(temporary, "w", compression=zipfile.ZIP_DEFLATED) as archive:
            archive.writestr("psd2json.json", json.dumps(metadata, ensure_ascii=False, indent=2))
            for name, data in sorted(files.items()):
                archive.writestr(name, data)
        temporary.replace(output)
    except Exception:
        temporary.unlink(missing_ok=True)
        raise

    return {
        "canvas": [width, height],
        "exportedLayers": len(files),
        "output": str(output),
        "compositionVerified": False,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("input", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--expected-source-name")
    parser.add_argument("--expected-canvas", help="Expected PSD canvas as WIDTHxHEIGHT")
    args = parser.parse_args()
    expected_canvas = None
    if args.expected_canvas:
        try:
            expected_canvas = tuple(int(value) for value in args.expected_canvas.lower().split("x", 1))
            if len(expected_canvas) != 2:
                raise ValueError()
        except ValueError:
            parser.error("--expected-canvas must use WIDTHxHEIGHT")
    try:
        print(json.dumps(convert_psd(args.input, args.output, args.expected_source_name, expected_canvas), ensure_ascii=False))
    except Exception as error:
        print(f"PSD conversion failed: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
