from contextlib import contextmanager
from http.client import HTTPConnection
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Thread
import unittest

from launch import DEFAULT, Preview, Store


@contextmanager
def server(store):
    with Preview(store, 0) as preview:
        worker = Thread(target=preview.serve_forever)
        worker.start()
        try:
            yield preview
        finally:
            preview.shutdown()
            worker.join()


def exchange(preview, path, method="GET", body=None, origin=None, host=None):
    headers = {"Host": host or preview.authority}
    if body is not None:
        headers["Content-Type"] = "application/json"
    if origin is not None:
        headers["Origin"] = origin
    client = HTTPConnection(preview.authority, timeout=3)
    try:
        client.request(method, path, json.dumps(body) if body is not None else None, headers)
        response = client.getresponse()
        return response.status, response.read()
    finally:
        client.close()


class PreviewTest(unittest.TestCase):
    def test_preview_and_daily_sentinel_can_run_side_by_side(self):
        with TemporaryDirectory() as root:
            root = Path(root).resolve()
            daily = Store(root / "daily")
            preview_store = Store(root / "preview")
            daily.replace(DEFAULT)
            with server(daily) as old, server(preview_store) as preview:
                self.assertNotEqual(old.server_port, preview.server_port)
                self.assertEqual(exchange(preview, "/")[0], 200)
                origin = "http://" + preview.authority
                self.assertEqual(exchange(preview, "/api/preferences", "PUT",
                                          {"density": "compact"}, origin)[0], 200)
            with server(preview_store) as restarted:
                self.assertEqual(json.loads(exchange(restarted, "/api/preferences")[1]),
                                 {"density": "compact"})
            with server(daily) as rolled_back:
                self.assertEqual(json.loads(exchange(rolled_back, "/api/preferences")[1]), DEFAULT)

    def test_preview_blocks_daily_paths_and_foreign_writes(self):
        with TemporaryDirectory() as root:
            store = Store(Path(root).resolve() / "preview")
            with server(store) as preview:
                self.assertEqual(exchange(preview, "/api/launch", "POST")[0], 404)
                self.assertEqual(exchange(preview, "/../todo/todo.db")[0], 404)
                self.assertEqual(exchange(preview, "/", host="swarm.uncle")[0], 403)
                self.assertEqual(exchange(preview, "/api/preferences", "PUT",
                                          DEFAULT, "http://swarm.uncle")[0], 403)
                self.assertEqual(exchange(preview, "/api/preferences", "PUT",
                                          {"daily": True}, "http://" + preview.authority)[0], 400)
                self.assertFalse(store.path.exists())

    def test_corruption_is_visible_and_reset_quarantines(self):
        with TemporaryDirectory() as root:
            store = Store(Path(root).resolve())
            store.path.write_text("broken", encoding="utf-8")
            with server(store) as preview:
                origin = "http://" + preview.authority
                self.assertEqual(exchange(preview, "/api/preferences")[0], 503)
                self.assertEqual(exchange(preview, "/api/preferences", "PUT", DEFAULT, origin)[0], 503)
                self.assertEqual(exchange(preview, "/api/preferences/reset", "POST", DEFAULT, origin)[0], 200)
                self.assertEqual(json.loads(exchange(preview, "/api/preferences")[1]), DEFAULT)
                quarantined, = store.directory.glob("preferences-corrupt-*.json")
                self.assertEqual(quarantined.read_text(encoding="utf-8"), "broken")

    def test_occupied_port_fails_closed(self):
        with TemporaryDirectory() as root:
            store = Store(Path(root).resolve())
            with server(store) as preview:
                with self.assertRaises(OSError):
                    Preview(store, preview.server_port)

    def test_redirected_store_cannot_write_to_daily_directory(self):
        with TemporaryDirectory() as root:
            root = Path(root).resolve()
            daily = root / "daily"
            daily.mkdir()
            redirect = root / "preview"
            try:
                redirect.symlink_to(daily, target_is_directory=True)
            except OSError as error:
                self.skipTest(f"Directory symlinks unavailable: {error}")
            with self.assertRaises(OSError):
                Store(redirect).save(DEFAULT)
            self.assertEqual(list(daily.iterdir()), [])


if __name__ == "__main__":
    unittest.main()
