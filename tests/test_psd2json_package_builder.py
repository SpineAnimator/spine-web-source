import json
import subprocess
import sys
import struct
import tempfile
import unittest
import zipfile
import zlib
from pathlib import Path

from tools.build_psd2json_package import validate_and_build


def png(width=2, height=3, alphas=None):
    def chunk(kind, data):
        body = kind + data
        return struct.pack(">I", len(data)) + body + struct.pack(">I", zlib.crc32(body) & 0xffffffff)
    alphas = alphas or [255] * (width * height)
    rows = b"".join(
        b"\x00" + b"".join(bytes((0, 0, 0, alphas[y * width + x])) for x in range(width))
        for y in range(height)
    )
    return (b"\x89PNG\r\n\x1a\n" +
            chunk(b"IHDR", struct.pack(">II", width, height) + b"\x08\x06\x00\x00\x00") +
            chunk(b"IDAT", zlib.compress(rows)) + chunk(b"IEND", b""))


def layer(path="images/spark.png", bounds=None, **extra):
    item = {"name": "spark", "index": 0, "set": False, "empty": False,
            "blendMode": "normal", "path": path, "bounds": bounds or [4, 5, 6, 8]}
    item.update(extra)
    return item


def make_archive(path, metadata=None, entries=None):
    if metadata is None:
        metadata = {"name": "sample.psd", "size": [100, 80],
                    "options": {"flattenOpacity": True}, "layers": [layer()]}
    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as archive:
        archive.writestr("sample.json", json.dumps(metadata))
        for name, data in ({"images/spark.png": png()} if entries is None else entries).items():
            archive.writestr(name, data)


class PackageBuilderTests(unittest.TestCase):
    def test_builds_normalized_zip_and_manifest_for_valid_psd2json(self):
        with tempfile.TemporaryDirectory() as directory:
            source = Path(directory) / "input.zip"
            output = Path(directory) / "output.zip"
            make_archive(source)
            report = validate_and_build(source, output)
            self.assertEqual(report["layers"], 1)
            with zipfile.ZipFile(output) as archive:
                names = set(archive.namelist())
                self.assertIn("sample.json", names)
                self.assertIn("images/spark.png", names)
                manifest = json.loads(archive.read("layers_manifest.json"))
                self.assertEqual(manifest["canvas"], {"width": 100, "height": 80})
                self.assertEqual(manifest["layers"][0]["bounds"],
                                 {"x": 4, "y": 5, "width": 2, "height": 3})
                item = manifest["layers"][0]
                self.assertEqual(item["role"], "effect")
                self.assertEqual(item["links"], [])
                self.assertEqual(item["alphaStats"], {
                    "totalPixels": 6, "transparentPixels": 0,
                    "translucentPixels": 0, "opaquePixels": 6,
                    "minAlpha": 255, "maxAlpha": 255,
                })


    def test_reports_transparent_translucent_and_opaque_pixel_counts(self):
        with tempfile.TemporaryDirectory() as directory:
            source = Path(directory) / "input.zip"
            output = Path(directory) / "output.zip"
            make_archive(source, entries={"images/spark.png": png(alphas=[0, 128, 255, 0, 128, 255])})
            validate_and_build(source, output)
            with zipfile.ZipFile(output) as archive:
                manifest = json.loads(archive.read("layers_manifest.json"))
            self.assertEqual(manifest["layers"][0]["alphaStats"], {
                "totalPixels": 6, "transparentPixels": 2,
                "translucentPixels": 2, "opaquePixels": 2,
                "minAlpha": 0, "maxAlpha": 255,
            })


    def test_reports_empty_duplicate_and_bounds_overlap_layers(self):
        with tempfile.TemporaryDirectory() as directory:
            source = Path(directory) / "input.zip"
            output = Path(directory) / "output.zip"
            first = layer(path="images/first.png", bounds=[0, 0, 4, 4])
            second = layer(path="images/second.png", bounds=[2, 2, 6, 6], index=1)
            empty = layer(path="images/unused.png", bounds=[0, 0, 1, 1], empty=True, index=2)
            metadata = {"name": "audit.psd", "size": [20, 20],
                        "options": {"flattenOpacity": True},
                        "layers": [first, second, empty]}
            make_archive(source, metadata=metadata, entries={
                "images/first.png": png(4, 4),
                "images/second.png": png(4, 4),
            })
            validate_and_build(source, output)
            with zipfile.ZipFile(output) as archive:
                manifest = json.loads(archive.read("layers_manifest.json"))
            audit = manifest["audit"]
            self.assertEqual(audit["emptyLayers"], [{"name": "spark", "index": 2, "hierarchy": ["spark"]}])
            self.assertEqual(audit["duplicateNames"], [{"name": "spark", "indices": [0, 1]}])
            self.assertEqual(len(audit["boundsOverlaps"]), 1)
            self.assertEqual(audit["boundsOverlaps"][0]["intersectionArea"], 4)

    def test_rejects_png_inflation_beyond_expected_scanline_size(self):
        with tempfile.TemporaryDirectory() as directory:
            source = Path(directory) / "input.zip"
            output = Path(directory) / "output.zip"
            def chunk(kind, data):
                body = kind + data
                return struct.pack(">I", len(data)) + body + struct.pack(">I", zlib.crc32(body) & 0xffffffff)
            oversized_raw = b"\x00" + (b"\x00" * (2 * 4)) + (b"X" * 100_000)
            oversized_png = (b"\x89PNG\r\n\x1a\n" +
                chunk(b"IHDR", struct.pack(">II", 2, 1) + b"\x08\x06\x00\x00\x00") +
                chunk(b"IDAT", zlib.compress(oversized_raw)) + chunk(b"IEND", b""))
            metadata = {"name": "oversized.png.psd", "size": [20, 20],
                "options": {"flattenOpacity": True},
                "layers": [layer(bounds=[0, 0, 2, 1])]}
            make_archive(source, metadata=metadata, entries={"images/spark.png": oversized_png})
            with self.assertRaisesRegex(ValueError, "exceeds expected"):
                validate_and_build(source, output)

    def test_rejects_zip_path_traversal(self):
        with tempfile.TemporaryDirectory() as directory:
            source = Path(directory) / "input.zip"
            output = Path(directory) / "output.zip"
            make_archive(source, entries={"../escape.png": png()})
            with self.assertRaisesRegex(ValueError, "unsafe"):
                validate_and_build(source, output)

    def test_rejects_missing_png(self):
        with tempfile.TemporaryDirectory() as directory:
            source = Path(directory) / "input.zip"
            output = Path(directory) / "output.zip"
            make_archive(source, entries={})
            with self.assertRaisesRegex(ValueError, "missing"):
                validate_and_build(source, output)

    def test_rejects_blend_mode_other_than_normal(self):
        with tempfile.TemporaryDirectory() as directory:
            source = Path(directory) / "input.zip"
            output = Path(directory) / "output.zip"
            make_archive(source, metadata={"size": [100, 80],
                "options": {"flattenOpacity": True},
                "layers": [layer(blendMode="multiply")]})
            with self.assertRaisesRegex(ValueError, "blend mode"):
                validate_and_build(source, output)

    def test_rejects_flatten_opacity_disabled(self):
        with tempfile.TemporaryDirectory() as directory:
            source = Path(directory) / "input.zip"
            output = Path(directory) / "output.zip"
            make_archive(source, metadata={"size": [100, 80],
                "options": {"flattenOpacity": False}, "layers": [layer()]})
            with self.assertRaisesRegex(ValueError, "flattenOpacity"):
                validate_and_build(source, output)

    def test_rejects_truncated_png_after_valid_ihdr(self):
        with tempfile.TemporaryDirectory() as directory:
            source = Path(directory) / "input.zip"
            output = Path(directory) / "output.zip"
            truncated = png()[:33]
            make_archive(source, entries={"images/spark.png": truncated})
            with self.assertRaisesRegex(ValueError, "PNG"):
                validate_and_build(source, output)

    def test_rejects_png_dimensions_that_disagree_with_layer_bounds(self):
        with tempfile.TemporaryDirectory() as directory:
            source = Path(directory) / "input.zip"
            output = Path(directory) / "output.zip"
            make_archive(source, entries={"images/spark.png": png(20, 30)})
            with self.assertRaisesRegex(ValueError, "bounds"):
                validate_and_build(source, output)


    def test_excludes_hidden_raster_layers_and_hidden_groups(self):
        with tempfile.TemporaryDirectory() as directory:
            source = Path(directory) / "input.zip"
            output = Path(directory) / "output.zip"
            visible = layer(path="images/visible.png", index=0, name="visible", visible=True)
            hidden = layer(path="images/hidden.png", index=1, name="hidden", visible=False)
            hidden_group = {
                "name": "hidden group", "index": 2, "set": True, "visible": False,
                "blendMode": "pass through",
                "layers": [layer(path="images/hidden-child.png", index=3, name="hidden child")],
            }
            make_archive(
                source,
                metadata={"name": "sample.psd", "size": [100, 80],
                          "options": {"flattenOpacity": True},
                          "layers": [visible, hidden, hidden_group]},
                entries={"images/visible.png": png()},
            )
            report = validate_and_build(source, output)
            self.assertEqual(report["layers"], 1)
            with zipfile.ZipFile(output) as archive:
                manifest = json.loads(archive.read("layers_manifest.json"))
                self.assertEqual([item["name"] for item in manifest["layers"]], ["visible"])
                self.assertEqual([item["index"] for item in manifest["layers"]], [0])


    def test_cli_builds_package_and_prints_machine_readable_report(self):
        with tempfile.TemporaryDirectory() as directory:
            source = Path(directory) / "input.zip"
            output = Path(directory) / "total_win_layers.zip"
            make_archive(source)
            script = Path(__file__).resolve().parents[1] / "tools" / "build_psd2json_package.py"
            result = subprocess.run(
                [sys.executable, str(script), str(source), str(output)],
                capture_output=True, text=True, check=False,
            )
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertEqual(json.loads(result.stdout), {
                "layers": 1, "files": 2, "canvas": [100, 80],
            })
            with zipfile.ZipFile(output) as archive:
                self.assertIn("layers_manifest.json", archive.namelist())


    def test_records_source_receipt_without_overclaiming_export_byte_binding(self):
        with tempfile.TemporaryDirectory() as directory:
            source = Path(directory) / "input.zip"
            output = Path(directory) / "total_win_layers.zip"
            receipt = Path(directory) / "source-manifest.json"
            metadata = {"name": "total.psd", "size": [1050, 677],
                        "options": {"flattenOpacity": True}, "layers": [layer()]}
            make_archive(source, metadata=metadata)
            receipt.write_text(json.dumps({
                "sourceFileName": "total.psd", "byteSize": 123456,
                "sha256": "a" * 64, "format": "PSD", "version": 1,
                "channels": 4, "depth": 8, "colorMode": 3,
                "canvas": {"width": 1050, "height": 677}, "headerOnly": True,
            }))
            report = validate_and_build(
                source, output, expected_source_name="total.psd",
                expected_canvas=(1050, 677), source_manifest_path=receipt,
            )
            self.assertEqual(report["sourceFileName"], "total.psd")
            self.assertEqual(report["sourceSha256"], "a" * 64)
            self.assertEqual(report["exportBinding"], "filename-and-canvas-only")
            self.assertFalse(report["exportBytesBoundToSourceSha256"])
            with zipfile.ZipFile(output) as archive:
                self.assertIn("source_manifest.json", archive.namelist())
                manifest = json.loads(archive.read("layers_manifest.json"))
                self.assertEqual(manifest["sourceProvenance"]["sourceSha256"], "a" * 64)
                self.assertEqual(manifest["sourceProvenance"]["canvas"],
                                 {"width": 1050, "height": 677})
                self.assertEqual(manifest["sourceProvenance"]["exportBinding"],
                                 "filename-and-canvas-only")
                self.assertFalse(manifest["sourceProvenance"]["exportBytesBoundToSourceSha256"])

    def test_rejects_export_metadata_for_a_different_source_name(self):
        with tempfile.TemporaryDirectory() as directory:
            source = Path(directory) / "input.zip"
            output = Path(directory) / "output.zip"
            make_archive(source, metadata={
                "name": "backup.psd", "size": [1050, 677],
                "options": {"flattenOpacity": True}, "layers": [layer()],
            })
            with self.assertRaisesRegex(ValueError, "source filename mismatch"):
                validate_and_build(source, output, expected_source_name="total.psd",
                                   expected_canvas=(1050, 677))

    def test_rejects_export_canvas_that_differs_from_exact_source(self):
        with tempfile.TemporaryDirectory() as directory:
            source = Path(directory) / "input.zip"
            output = Path(directory) / "output.zip"
            make_archive(source, metadata={
                "name": "total.psd", "size": [640, 480],
                "options": {"flattenOpacity": True}, "layers": [layer()],
            })
            with self.assertRaisesRegex(ValueError, "canvas mismatch"):
                validate_and_build(source, output, expected_source_name="total.psd",
                                   expected_canvas=(1050, 677))


if __name__ == "__main__":
    unittest.main()
