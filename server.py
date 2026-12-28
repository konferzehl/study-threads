"""Local notebook where every past prompt, note and AI reply stays editable.

Run: python3 server.py   then open http://localhost:8765
"""
import json
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote

import ai
import store

PORT = 8765
ROOT = Path(__file__).resolve().parent
TYPES = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".mjs": "text/javascript; charset=utf-8",
    ".woff2": "font/woff2",
}
# Only these files can be requested, by URL path. New ones need a restart.
STATIC = {f"/{file.relative_to(base).as_posix()}": file
          for base, pattern in ((ROOT / "web", "**/*"), (ROOT, "vendor/**/*"))
          for file in base.glob(pattern) if file.suffix in TYPES}
STATIC["/"] = ROOT / "web/index.html"

# (method, first part of the path after /api/, number of parts after that) -> function.
# It gets those parts, then the JSON body of a PUT or POST. A returned str is sent as plain text, the rest as JSON.
ROUTES = {
    ("GET", "models", 1): ai.model_names,
    ("GET", "notebooks", 0): store.notebook_names,
    ("GET", "notebooks", 1): store.read_notebook,
    ("PUT", "notebooks", 1): store.write_notebook,
    ("DELETE", "notebooks", 1): store.delete_notebook,
    ("POST", "rename", 0): lambda body: store.rename_notebook(body["from"], body["to"]),
    ("GET", "history", 1): store.version_names,
    ("GET", "history", 2): store.read_version,
    ("PUT", "history", 1): store.keep_version,
    ("POST", "sources", 0): lambda body: {"id": store.add_source(body["text"])},
    ("GET", "sources", 1): store.read_source,
}


class Handler(BaseHTTPRequestHandler):
    def handle_request(self):
        # Keep other websites open in the browser away from this server.
        hosts = {f"localhost:{PORT}", f"127.0.0.1:{PORT}"}
        origin = self.headers.get("Origin")
        if self.headers.get("Host") not in hosts or (
                origin and origin not in {f"http://{h}" for h in hosts}):
            return self.send_json(403, {"error": "forbidden"})
        try:
            if self.command == "GET" and self.path in STATIC:
                file = STATIC[self.path]
                self.send(200, file.read_bytes(), TYPES[file.suffix])
            elif (self.command, self.path) == ("POST", "/api/run"):
                self.send_events(ai.run(self.read_json()))
            else:
                self.call_api()
        except store.NotFound as e:
            self.send_json(404, {"error": str(e)})
        except ValueError as e:
            self.send_json(400, {"error": str(e)})

    do_GET = do_POST = do_PUT = do_DELETE = handle_request

    def call_api(self):
        prefix, _, path = self.path.partition("/api/")
        name, *args = [unquote(part) for part in path.split("/")]
        function = ROUTES.get((self.command, name, len(args))) if not prefix else None
        if not function:
            raise store.NotFound("not found")
        if self.command in ("PUT", "POST"):
            args.append(self.read_json())
        result = function(*args)
        if isinstance(result, str):
            self.send(200, result.encode(), "text/plain; charset=utf-8")
        else:
            self.send_json(200, {} if result is None else result)

    def read_json(self):
        return json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))))

    def send_json(self, status, data):
        self.send(status, json.dumps(data).encode(), "application/json")

    def send(self, status, data, content_type):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        self.wfile.write(data)

    def send_events(self, events):
        """Send one JSON object per line, as they arrive."""
        self.send_response(200)
        self.send_header("Content-Type", "application/x-ndjson")
        self.end_headers()
        try:
            for event in events:
                self.wfile.write((json.dumps(event) + "\n").encode())
                self.wfile.flush()
        except (BrokenPipeError, ConnectionResetError):
            pass  # Stop was pressed or the page was closed
        finally:
            events.close()  # kills the CLI if it is still running

    def log_message(self, *args):
        pass


if __name__ == "__main__":
    store.NOTEBOOKS.mkdir(exist_ok=True)
    print(f"Notebook running at http://localhost:{PORT}  (Ctrl+C to stop)")
    try:
        ThreadingHTTPServer(("127.0.0.1", PORT), Handler).serve_forever()
    except KeyboardInterrupt:
        pass
