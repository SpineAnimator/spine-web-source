import hashlib
import json
import struct
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

from tools.verify_total_psd_source_header import inspect_psd_source


def psd_header(width=1050, height=677, version=1, channels=4, depth=8, color_mode=3,
               reserved=b"\\0" * 6, signature=b"8BPS"):
    return (signature + struct.pack(">H", version) + reserved +
            struct.pack(">HIIHH", channels, height, width, depth, color_mode))


class TotalPsdSourceHeaderTests(unittest.TestCase):
    def write_source(self, directory, name="total.psd", data=None):
        path = Path(directory) / name
        path.write_bytes((psd_header() + b"source-body") if data is None else data)
        return path

    def test_accepts_only_exact_total_source_identity_and_records_sha256(self):
        with tempfile.TemporaryDirectory() as directory:
            source = self.write_source(directory)
            receipt = inspect_psd_source(source, expected_name="total.psd",
                                         expected_canvas=(1050, 677))
            self.assertEqual(receipt["sourceFileName"], "total.psd")
            self.assertEqual(receipt["canvas"], {"width": 1050, "height": 677})
            self.assertEqual(receipt["sha256"], hashlib.sha256(source.read_bytes()).hexdigest())
            self.assertEqual(receipt["byteSize"], source.stat().st_size)
            self.assertEqual(receipt["format"], "PSD")
            self.assertTrue(receipt["headerOnly"])

    def test_rejects_backup_or_renamed_source(self):
        with tempfile.TemporaryDirectory() as directory:
            source = self.write_source(directory, "total-copy.psd")
            with self.assertRaisesRegex(ValueError, "filename mismatch"):
                inspect_psd_source(source, expected_name="total.psd",
                                   expected_canvas=(1050, 677))

    def test_rejects_different_canvas(self):
        with tempfile.TemporaryDirectory() as directory:
            source = self.write_source(directory, data=psd_header(width=640, height=480) + b"body")
            with self.assertRaisesRegex(ValueError, "canvas mismatch"):
                inspect_psd_source(source, expected_name="total.psd",
                                   expected_canvas=(1050, 677))

    def test_rejects_non_psd_magic_and_unsupported_version(self):
        with tempfile.TemporaryDirectory() as directory:
            source = self.write_source(directory, data=psd_header(signature=b"NOPE") + b"body")
            with self.assertRaisesRegex(ValueError, "signature"):
                inspect_psd_source(source)
            source.write_bytes(psd_header(version=3) + b"body")
            with self.assertRaisesRegex(ValueError, "version"):
                inspect_psd_source(source)

    def test_rejects_nonzero_reserved_bytes_and_invalid_dimensions(self):
        with tempfile.TemporaryDirectory() as directory:
            source = self.write_source(directory, data=psd_header(reserved=b"123456") + b"body")
            with self.assertRaisesRegex(ValueError, "reserved"):
                inspect_psd_source(source)
            source.write_bytes(psd_header(width=0) + b"body")
            with self.assertRaisesRegex(ValueError, "dimensions"):
                inspect_psd_source(source)

    def test_rejects_truncated_header(self):
        with tempfile.TemporaryDirectory() as directory:
            source = self.write_source(directory, data=b"8BPS\\x00\\x01")
            with self.assertRaisesRegex(ValueError, "truncated"):
                inspect_psd_source(source)

    def test_cli_writes_machine_readable_source_receipt(self):
        with tempfile.TemporaryDirectory() as directory:
            source = self.write_source(directory)
            receipt = Path(directory) / "source-manifest.json"
            script = Path(__file__).resolve().parents[1] / "tools" / "verify_total_psd_source_header.py"
            result = subprocess.run(
                [sys.executable, str(script), str(source), str(receipt),
                 "--expected-name", "total.psd", "--expected-canvas", "1050x677"],
                capture_output=True, text=True, check=False,
            )
            self.assertEqual(result.returncode, 0, result.stderr)
            parsed = json.loads(receipt.read_text())
            self.assertEqual(parsed["sourceFileName"], "total.psd")
            self.assertEqual(parsed["canvas"], {"width": 1050, "height": 677})


    def test_ubuntu_workflow_requires_original_psd_and_official_export_from_same_release(self):
        workflow = (Path(__file__).resolve().parents[1] /
                    ".github" / "workflows" / "psd2json-linux-package.yml").read_text()
        self.assertIn("--pattern 'total.psd'", workflow)
        self.assertIn("--pattern 'psd2json-export.zip'", workflow)
        self.assertIn("verify_total_psd_source_header.py", workflow)
        self.assertIn("--expected-name total.psd --expected-canvas 1050x677", workflow)
        self.assertIn("--expected-source-name total.psd --expected-canvas 1050x677", workflow)
        self.assertIn("--source-manifest incoming/source-manifest.json", workflow)
        self.assertIn("Never substitute psd-tools, ag-psd, another exporter, or another PSD.", workflow)

    def test_ubuntu_workflow_publishes_only_the_validated_package_to_the_same_release(self):
        workflow = (Path(__file__).resolve().parents[1] /
                    ".github" / "workflows" / "psd2json-linux-package.yml").read_text()
        publish = workflow.split("  publish-release:", 1)[1]
        self.assertIn("needs: validate-and-package", publish)
        self.assertIn("contents: write", publish)
        self.assertIn('gh release upload "$RELEASE_TAG" total_win_layers.zip --clobber', publish)


if __name__ == "__main__":
    unittest.main()
