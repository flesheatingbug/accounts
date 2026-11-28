"""Runs the Accounts Flask backend inside the Android app (phone-only mode).

Requests never touch the network: the WebView hands each request to `request()`, which runs it
through Flask's test client and returns a response object Java reads in chunks.
"""
import base64
import io
import json
import os
import threading

_client = None
_lock = threading.Lock()


def start(files_dir, currency="EUR", locale="en-IE"):
    global _client
    with _lock:
        if _client is not None:
            return
        data = os.path.join(files_dir, "data")
        os.makedirs(data, exist_ok=True)
        os.environ["DATA_DIR"] = data
        os.environ["ACCOUNTS_EMBEDDED"] = "1"   # no server-side ntfy thread on the phone
        os.environ.setdefault("CURRENCY", currency)
        os.environ.setdefault("LOCALE", locale)
        from app.main import app  # noqa: E402  (DATA_DIR must be set first)
        _client = app.test_client()


class Resp:
    def __init__(self, resp):
        self._resp = resp
        self._it = iter(resp.response)

    def status(self):
        return self._resp.status_code

    def reason(self):
        return self._resp.status.split(" ", 1)[1] if " " in self._resp.status else "OK"

    def mimetype(self):
        return self._resp.mimetype or "application/octet-stream"

    def charset(self):
        return self._resp.mimetype_params.get("charset", "utf-8")

    def headers_json(self):
        return json.dumps({k: v for k, v in self._resp.headers.items() if k.lower() != "set-cookie"})

    def next_b64(self):
        """Next body chunk as base64, or None when finished."""
        for chunk in self._it:
            if isinstance(chunk, str):
                chunk = chunk.encode()
            if chunk:
                return base64.b64encode(chunk).decode()
        self.close()
        return None

    def all_bytes(self):
        out = b"".join(c.encode() if isinstance(c, str) else c for c in self._it)
        self.close()
        return out

    def close(self):
        try:
            self._resp.close()
        except Exception:  # noqa: BLE001
            pass


def get_json(path):
    """Convenience for background jobs: GET path and return the body as text."""
    return request("GET", path).all_bytes().decode("utf-8", "replace")


def request(method, path, headers_json="{}", body_kind="none", payload=""):
    headers = json.loads(headers_json or "{}")
    kwargs = {}
    if body_kind == "text":
        kwargs["data"] = payload.encode()
    elif body_kind == "form":
        fields = json.loads(payload or "{}")
        data = {}
        for k, v in fields.items():
            if isinstance(v, dict) and "b64" in v:
                data[k] = (io.BytesIO(base64.b64decode(v["b64"])), v.get("filename") or "file")
            else:
                data[k] = v
        kwargs["data"] = data
        kwargs["content_type"] = "multipart/form-data"
        headers.pop("content-type", None)
        headers.pop("Content-Type", None)
    resp = _client.open(path, method=method, headers=headers, buffered=False,
                        follow_redirects=(method == "GET"), **kwargs)
    return Resp(resp)
