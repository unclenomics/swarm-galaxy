"""Loopback-only launcher for the devsaas preview."""
import argparse
from http.server import BaseHTTPRequestHandler, HTTPServer
import json
from pathlib import Path
import socket
import tempfile
import time

ROOT = Path(__file__).resolve().parent
PROFILE = json.loads((ROOT / "profile.json").read_text(encoding="utf-8"))
ASSETS = {
    "/": ("index.html", "text/html"),
    "/app.js": ("app.js", "text/javascript"),
    "/contracts.js": ("contracts.js", "text/javascript"),
    "/components.js": ("components.js", "text/javascript"),
    "/fixtures.js": ("fixtures.js", "text/javascript"),
    "/styles.css": ("styles.css", "text/css"),
    "/marketing/screen.js": ("marketing/screen.js", "text/javascript"),
    "/marketing/atlas.js": ("marketing/atlas.js", "text/javascript"),
    "/marketing/month.js": ("marketing/month.js", "text/javascript"),
    "/marketing/marketing.css": ("marketing/marketing.css", "text/css"),
    "/studio/screen.js": ("studio/screen.js", "text/javascript"),
    "/studio/model.js": ("studio/model.js", "text/javascript"),
    "/studio/studio.css": ("studio/studio.css", "text/css"),
}
DEFAULT = {"density": "comfortable"}


def valid_preferences(value):
    return (
        isinstance(value, dict)
        and set(value) == {"density"}
        and value["density"] in ("comfortable", "compact")
    )


class Store:
    def __init__(self, directory):
        self.directory = directory
        self.path = directory / "preferences.json"

    def check_location(self):
        if self.directory.resolve() != self.directory.absolute() or self.path.is_symlink():
            raise OSError("Preview store cannot use a redirected path")

    def read(self):
        self.check_location()
        try:
            data = json.loads(self.path.read_text(encoding="utf-8"))
        except FileNotFoundError:
            return DEFAULT.copy()
        if not valid_preferences(data):
            raise ValueError("Invalid preview preferences")
        return data

    def save(self, value):
        self.read()  # Preserve corrupt data until an explicit reset can quarantine it.
        self.replace(value)

    def replace(self, value):
        self.check_location()
        self.directory.mkdir(parents=True, exist_ok=True)
        temporary = None
        try:
            with tempfile.NamedTemporaryFile(
                mode="w", encoding="utf-8", dir=self.directory, delete=False
            ) as output:
                temporary = Path(output.name)
                json.dump(value, output)
            temporary.replace(self.path)
        finally:
            if temporary is not None:
                temporary.unlink(missing_ok=True)

    def reset(self):
        self.check_location()
        try:
            self.read()
        except ValueError:
            self.path.rename(self.directory / f"preferences-corrupt-{time.time_ns()}.json")
        self.replace(DEFAULT)


class Handler(BaseHTTPRequestHandler):
    def setup(self):
        super().setup()
        self.connection.settimeout(5)

    def respond(self, status, body, mime="application/json"):
        self.send_response(status)
        self.send_header("Content-Type", mime + "; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header(
            "Content-Security-Policy",
            "default-src 'none'; script-src 'self'; style-src 'self'; "
            "connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
        )
        self.end_headers()
        self.wfile.write(body)

    def reply(self, status, value):
        self.respond(status, json.dumps(value).encode("utf-8"))

    def local(self):
        if self.headers.get("Host") == self.server.authority:
            return True
        self.reply(403, {"error": "Unexpected host"})
        return False

    def do_GET(self):
        if not self.local():
            return
        if self.path in ASSETS:
            path, mime = ASSETS[self.path]
            self.respond(200, (ROOT / path).read_bytes(), mime)
        elif self.path == "/api/preferences":
            try:
                self.reply(200, self.server.store.read())
            except (ValueError, OSError):
                self.reply(503, {"error": "Preview preference store unavailable"})
        else:
            self.reply(404, {"error": "Unknown preview route"})

    def do_PUT(self):
        self.write_preferences("/api/preferences", reset=False)

    def do_POST(self):
        self.write_preferences("/api/preferences/reset", reset=True)

    def write_preferences(self, route, reset):
        if not self.local():
            return
        if self.path != route:
            self.reply(404, {"error": "Unknown preview route"})
            return
        if self.headers.get("Origin") != "http://" + self.server.authority:
            self.reply(403, {"error": "Unexpected origin"})
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if self.headers.get("Content-Type") != "application/json" or not 0 < length <= 128:
                raise ValueError
            value = json.loads(self.rfile.read(length))
            if not valid_preferences(value):
                raise ValueError
        except ValueError:
            self.reply(400, {"error": "Invalid preview preference"})
            return
        try:
            if reset:
                self.server.store.reset()
                value = DEFAULT
            else:
                self.server.store.save(value)
            self.reply(200, value)
        except (ValueError, OSError):
            self.reply(503, {"error": "Preview preference store unavailable"})


class Preview(HTTPServer):
    def server_bind(self):
        if hasattr(socket, "SO_EXCLUSIVEADDRUSE"):
            self.allow_reuse_address = False
            self.socket.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        super().server_bind()

    def __init__(self, store, port):
        super().__init__(("127.0.0.1", port), Handler)
        self.store = store
        self.authority = f"127.0.0.1:{self.server_port}"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.parse_args()
    store = Store(Path.home() / ".gravity-engine-devsaas")
    if PROFILE != {
        "channel": "devsaas",
        "host": "127.0.0.1",
        "port": 18765,
        "dataNamespace": "gravity-engine-devsaas",
        "updates": "manual-devsaas",
    }:
        parser.error("Unexpected devsaas profile")
    try:
        with Preview(store, PROFILE["port"]) as server:
            print(f"Gravity Engine SaaS preview: http://{server.authority}", flush=True)
            server.serve_forever()
    except KeyboardInterrupt:
        pass
    except OSError as error:
        parser.exit(1, f"Could not start the devsaas preview: {error}\n")


if __name__ == "__main__":
    main()
