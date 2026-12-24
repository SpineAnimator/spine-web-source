import json
import struct
import tempfile
import unittest
import zipfile
import zlib
from pathlib import Path

from tools.build_psd2json_package import validate_and_build


def png(width=2, height=3):
    def chunk(kind, data):
        body = kind + data
        return struct.pack(">I", len(data)) + body + struct.pack(">I", zlib.crc32(body) & 0xffffffff)
    rows = b"".join(b"\x00" + b"\x00\x00\x00\xff" * width for _ in range(height))
    return (b"\x89PNG\r\n\x1a\n" +
            chunk(b"IHDR", struct.pack(">II", width, height) + b"\x08\x06\x00\x00\x00") +
            chunk(b"IDAT", zlib.compress(rows)) + chunk(b"IEND", b""))


def layer(path="images/spark.png", bounds=None, **extra):
    item = {"name": "spark", "index": 0, "set": False, "empty": False,
            "blendMode": "normal", "path": path, "bounds": bounds or [4, 5, 6, 8], "alphaStats": {"totalPixels": 6, "nonTransparentPixels": 4, "opaquePixels": 2}}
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
                self.assertEqual(manifest["layers"][0]["alphaStats"]["opaquePixels"], 2)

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


    def test_reports_overlapping_layer_bounds(self):
        with tempfile.TemporaryDirectory() as directory:
            source = Path(directory) / "input.zip"
            output = Path(directory) / "output.zip"
            metadata = {"name": "overlap.psd", "size": [100, 80],
                "options": {"flattenOpacity": True},
                "layers": [
                    layer(path="images/a.png", bounds=[4, 5, 6, 8], index=0),
                    layer(path="images/b.png", bounds=[5, 6, 8, 9], index=1, name="spark-2"),
                ]}
            make_archive(source, metadata=metadata,
                entries={"images/a.png": png(), "images/b.png": png()})
            validate_and_build(source, output)
            with zipfile.ZipFile(output) as archive:
                manifest = json.loads(archive.read("layers_manifest.json"))
                self.assertEqual(len(manifest["analysis"]["overlaps"]), 1)
                self.assertEqual(manifest["analysis"]["overlaps"][0]["intersection"],
                                 {"x": 5.0, "y": 6.0, "width": 1.0, "height": 2.0})

    def test_reports_duplicate_layer_images_by_content_hash(self):
        with tempfile.TemporaryDirectory() as directory:
            source = Path(directory) / "input.zip"
            output = Path(directory) / "output.zip"
            metadata = {"name": "duplicates.psd", "size": [100, 80],
                "options": {"flattenOpacity": True},
                "layers": [
                    layer(path="images/a.png", bounds=[0, 0, 2, 3], index=0),
                    layer(path="images/b.png", bounds=[10, 10, 12, 13], index=1, name="spark-copy"),
                ]}
            same = png()
            make_archive(source, metadata=metadata,
                entries={"images/a.png": same, "images/b.png": same})
            validate_and_build(source, output)
            with zipfile.ZipFile(output) as archive:
                manifest = json.loads(archive.read("layers_manifest.json"))
                self.assertEqual(len(manifest["analysis"]["duplicateAssets"]), 1)
                self.assertEqual(manifest["analysis"]["duplicateAssets"][0]["indices"], [0, 1])


if __name__ == "__main__":
    unittest.main()
