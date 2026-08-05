from __future__ import annotations

import json
from pathlib import Path
import re
import unittest


ROOT = Path(__file__).resolve().parents[1]


class ReleaseMetadataTests(unittest.TestCase):
    def test_desktop_versions_are_aligned(self):
        package = json.loads((ROOT / "package.json").read_text(encoding="utf-8"))
        tauri = json.loads((ROOT / "src-tauri/tauri.conf.json").read_text(encoding="utf-8"))
        cargo = (ROOT / "src-tauri/Cargo.toml").read_text(encoding="utf-8")
        cargo_version = re.search(r'(?ms)^\[package\].*?^version\s*=\s*"([^"]+)"', cargo).group(1)
        self.assertEqual(package["version"], "0.0.1")
        self.assertEqual({package["version"], tauri["version"], cargo_version}, {"0.0.1"})

    def test_release_workflow_uses_uppercase_v_tags(self):
        workflow = (ROOT / ".github/workflows/build-windows.yml").read_text(encoding="utf-8")
        self.assertIn('tags: ["V*"]', workflow)
        self.assertIn("^V", workflow)
        self.assertNotIn("refs/tags/v", workflow)


if __name__ == "__main__":
    unittest.main()
