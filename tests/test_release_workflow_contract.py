import unittest
from pathlib import Path


class ReleaseWorkflowContractTests(unittest.TestCase):
    def test_release_workflow_publishes_validated_zip_back_to_source_release(self):
        workflow = Path(".github/workflows/psd2json-linux-package.yml").read_text()
        self.assertIn("  contents: read", workflow)
        self.assertIn("  publish-release:", workflow)
        self.assertIn("      contents: write", workflow)
        self.assertIn("gh release upload", workflow)
        self.assertIn("total_win_layers.zip", workflow)
        self.assertIn("if: github.event_name == 'workflow_dispatch' || github.event_name == 'release'", workflow)

    def test_release_workflow_downloads_and_guards_the_exact_approved_psd(self):
        workflow = Path(".github/workflows/psd2json-linux-package.yml").read_text()
        self.assertIn("--pattern 'total.psd'", workflow)
        self.assertIn("--expected-source-name total.psd --expected-canvas 1050x677", workflow)

    def test_converter_changes_are_included_in_push_validation_paths(self):
        workflow = Path(".github/workflows/psd2json-linux-package.yml").read_text()
        push_section = workflow.split("  push:\n", 1)[1]
        self.assertIn("'tools/convert_psd_with_psd_tools.py'", push_section)


if __name__ == "__main__":
    unittest.main()
