from pathlib import Path
import hashlib, json, tempfile, unittest

from static_release import build


class Static(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.output = Path(tmp.name) / "dist"
        build(self.output)

    def test_no_backend(self):
        js = (self.output / "app.js").read_text()
        self.assertNotIn("/api/", js)
        self.assertNotIn("/readyz", js)
        self.assertNotIn("method:", js)
        self.assertIn("On-device inference", (self.output / "index.html").read_text())
        self.assertEqual(len(list(self.output.rglob("*.jpg"))), 3)
        self.assertFalse(list(self.output.rglob("*.py")))

    def test_gallery_and_model(self):
        assets = self.output / "runtime"
        info = json.loads((assets / "model.json").read_text())
        self.assertEqual((assets / "gallery.bin").stat().st_size, 1940 * 770 * 4)
        self.assertEqual(sum((assets / p).stat().st_size for p in info["parts"]), info["bytes"])
        for k, digest in info["sha256"].items():
            self.assertEqual(hashlib.sha256((assets / k).read_bytes()).hexdigest(), digest)

    def test_examples(self):
        photos = json.loads((self.output / "examples.json").read_text())
        self.assertEqual(len(photos), 3)
        for photo in photos:
            self.assertTrue((self.output / photo["path"]).is_file())
            self.assertEqual(len(photo["matches"]), 5)
            self.assertIn(Path(photo["source"]).name, (self.output / "credits.html").read_text())
