import json
import tempfile
import unittest
import zipfile
from pathlib import Path
from unittest.mock import patch

from PIL import Image
from psd_tools.constants import BlendMode, ColorMode

from tools.convert_psd_with_psd_tools import convert_psd


class FakeLayer:
    def __init__(self, name, bbox=(2, 3, 7, 9), children=None, kind="pixel",
                 visible=True, blend=BlendMode.NORMAL):
        self.name = name
        self.bbox = bbox
        self.children = children
        self.kind = kind
        self.visible = visible
        self.blend_mode = blend
        self.clipping = False

    def __iter__(self):
        return iter(self.children or [])

    def is_visible(self):
        return self.visible

    def is_group(self):
        return self.children is not None

    def has_clip_layers(self):
        return False

    def composite(self):
        return Image.new("RGBA", (self.bbox[2] - self.bbox[0],
                                  self.bbox[3] - self.bbox[1]), (255, 0, 0, 255))


class FakePSD(list):
    width = 20
    height = 10
    color_mode = ColorMode.RGB
    depth = 8


class PSDToolsConverterTests(unittest.TestCase):
    def run_conversion(self, layers, directory):
        source = Path(directory) / "fixture.psd"
        output = Path(directory) / "export.zip"
        source.write_bytes(b"fixture")
        with patch("tools.convert_psd_with_psd_tools.PSDImage.open",
                   return_value=FakePSD(layers)):
            report = convert_psd(source, output)
        return output, report

    def test_exports_visible_pixel_layers_and_preserves_group_hierarchy(self):
        group = FakeLayer("Group", children=[FakeLayer("Visible"), FakeLayer("Hidden", visible=False)])
        with tempfile.TemporaryDirectory() as directory:
            output, report = self.run_conversion([group, FakeLayer("Top")], directory)
            self.assertEqual(report["exportedLayers"], 2)
            with zipfile.ZipFile(output) as archive:
                metadata = json.loads(archive.read("psd2json.json"))
                self.assertEqual(metadata["layers"][0]["index"], 0)
                self.assertEqual(metadata["layers"][0]["layers"][0]["index"], 1)
                self.assertEqual(metadata["layers"][1]["index"], 2)
                self.assertEqual(len([name for name in archive.namelist()
                                      if name.endswith(".png")]), 2)

    def test_rejects_visible_non_pixel_layers_instead_of_silently_dropping_them(self):
        with tempfile.TemporaryDirectory() as directory:
            with self.assertRaisesRegex(ValueError, "Unsupported visible layer kind"):
                self.run_conversion([FakeLayer("Text", kind="type")], directory)

    def test_rejects_non_normal_pixel_blend_mode(self):
        with tempfile.TemporaryDirectory() as directory:
            with self.assertRaisesRegex(ValueError, "Unsupported layer blend mode"):
                self.run_conversion([FakeLayer("Multiply", blend=BlendMode.MULTIPLY)], directory)


if __name__ == "__main__":
    unittest.main()
