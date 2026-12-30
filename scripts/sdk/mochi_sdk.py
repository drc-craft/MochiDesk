"""MochiBridge client. Python 3.9+, standard library only."""
import http.client
import json
import threading
from contextlib import contextmanager
from pathlib import Path


class BridgeError(RuntimeError):
    def __init__(self, status):
        self.status = status
        super().__init__(f"MochiBridge HTTP {status}")


class Mochi:
    def __init__(self, discovery=None):
        path = discovery or Path.home() / ".mochidesk" / "bridge.json"
        info = json.loads(Path(path).read_text(encoding="utf-8"))
        port = info["port"]
        if info["version"] != 1 or type(port) is not int or not 1 <= port <= 65535:
            raise ValueError("Unsupported bridge")
        self._port = port
        self._auth = "Bearer " + info["token"]

    @contextmanager
    def _open(self, path, data=None):
        conn = http.client.HTTPConnection("127.0.0.1", self._port, timeout=5)
        try:
            headers = {"Authorization": self._auth, "Content-Type": "application/json"}
            body = None if data is None else json.dumps(data).encode()
            conn.request("GET" if data is None else "POST", "/v1/" + path, body, headers)
            if path == "events":
                conn.sock.settimeout(None)
            with conn.getresponse() as response:
                if response.status != 200:
                    raise BridgeError(response.status)
                yield response
        finally:
            conn.close()

    def request(self, path, data=None):
        with self._open(path, data) as response:
            return json.load(response)

    def state(self):
        return self.request("state")

    def actors(self):
        return self.state()["actors"]

    def act(self, actor="main", **action):
        return self.request("act", dict(action, actor=actor))

    def move(self, actor, x, y, lease_id):
        return self.request("move", dict(actor=actor, x=x, y=y, lease_id=lease_id))

    def events(self):
        with self._open("events") as response:
            for line in response:
                if line.startswith(b"data:"):
                    yield json.loads(line[5:])

    @contextmanager
    def lease(self, actors, ttl_ms=15000):
        payload = dict(actors=list(actors), ttl_ms=ttl_ms)
        lease_id = self.request("lease", payload)["lease_id"]
        payload["lease_id"] = lease_id
        stop = threading.Event()
        errors = []

        def heartbeat():
            while not stop.wait(ttl_ms / 3000):
                try:
                    self.request("lease", payload)
                except Exception as exc:
                    errors.append(exc)
                    break

        thread = threading.Thread(target=heartbeat, daemon=True)
        thread.start()
        try:
            yield lease_id
            if errors:
                raise errors[0]
        finally:
            stop.set()
            thread.join()
            try:
                self.request("lease", dict(payload, release=True))
            except (BridgeError, OSError, http.client.HTTPException):
                pass  # Never mask a plugin exception. The bounded TTL is the fallback.
