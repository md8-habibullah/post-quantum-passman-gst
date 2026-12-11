#!/usr/bin/env python3
"""mock_webdav.py - a tiny WebDAV server for testing Hexis's backup targets.

DEVELOPMENT ONLY. Python standard library only. Listens on 127.0.0.1 and nowhere else. Files are kept
in memory.

It is a strict stand-in, not a permissive one: every request needs the right Basic login, a write into
a folder that does not exist is refused (409), MKCOL of an existing folder answers 405, If-Match and
If-None-Match are enforced (412), and PROPFIND answers only `Depth: 1`.

The WebDAV folder is at  /dav/  and is the only folder that exists at the start.
  /moved/...   answers 301 to /landing/..., to prove that the client does not follow redirects
  /plain/...   answers every WebDAV method with 405, like an ordinary web server

Switches:
  --weak-etags          answer ETags as W/"..." (nginx and some proxies do)
  --ignore-conditions   write whatever If-Match / If-None-Match say
Control (refuses requests that carry an Origin header):
  GET  /__mock/state    {"files": [...], "folders": [...], "landed": n}

With --port 0 the OS picks a free port; the first stdout line is then  MOCK_DAV_PORT=<n>.
The password is never printed.

Example:
  python3 scripts/mock_webdav.py --port 9334 --user me --password mockpassword
"""

import argparse
import base64
import hashlib
import hmac
import json
import threading
import urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

ROOT = ("dav",)


class State:
    def __init__(self, args):
        self.args = args
        self.lock = threading.Lock()
        self.folders = {ROOT}
        self.files = {}
        self.landed = 0
        login = f"{args.user}:{args.password}".encode()
        self.authorization = "Basic " + base64.b64encode(login).decode()

    def etag(self, body):
        tag = '"' + hashlib.md5(body).hexdigest() + '"'
        return "W/" + tag if self.args.weak_etags else tag


def parts_of(path):
    raw = urllib.parse.urlsplit(path).path
    return tuple(urllib.parse.unquote(p) for p in raw.split("/") if p)


def href_of(parts, folder):
    text = "/" + "/".join(urllib.parse.quote(p, safe="") for p in parts)
    return text + "/" if folder else text


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    state = None

    def log_message(self, fmt, *args):
        pass

    def body(self):
        return self.rfile.read(int(self.headers.get("content-length") or 0))

    def answer(self, status, body=b"", headers=()):
        self.send_response(status)
        for name, value in headers:
            self.send_header(name, value)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def begin(self):
        """The path as parts and the request body, or None after answering."""
        parts = parts_of(self.path)
        body = self.body()
        if parts[:1] == ("landing",):
            with self.state.lock:
                self.state.landed += 1
            self.answer(200)
            return None
        given = self.headers.get("authorization", "")
        if not hmac.compare_digest(given.encode(), self.state.authorization.encode()):
            self.answer(401, headers=[("WWW-Authenticate", 'Basic realm="mock"')])
            return None
        if parts[:1] == ("moved",):
            target = "/landing/" + "/".join(parts[1:])
            self.answer(301, headers=[("Location", target)])
            return None
        if parts[:1] == ("plain",):
            self.answer(405)
            return None
        return parts, body

    def do_GET(self):
        if self.path == "/__mock/state":
            return self.control()
        got = self.begin()
        if got is None:
            return
        with self.state.lock:
            data = self.state.files.get(got[0])
        if data is None:
            return self.answer(404)
        self.answer(200, data, [("ETag", self.state.etag(data))])

    def do_HEAD(self):
        self.do_GET()

    def do_PUT(self):
        got = self.begin()
        if got is None:
            return
        parts, body = got
        with self.state.lock:
            if parts[:-1] not in self.state.folders:
                return self.answer(409)
            if parts in self.state.folders:
                return self.answer(405)
            old = self.state.files.get(parts)
            if not self.state.args.ignore_conditions:
                if self.headers.get("if-none-match") == "*" and old is not None:
                    return self.answer(412)
                wanted = self.headers.get("if-match")
                # A weak ETag never satisfies If-Match.
                if wanted is not None and (
                    old is None or wanted != '"' + hashlib.md5(old).hexdigest() + '"'
                ):
                    return self.answer(412)
            self.state.files[parts] = body
        self.answer(201 if old is None else 204, headers=[("ETag", self.state.etag(body))])

    def do_DELETE(self):
        got = self.begin()
        if got is None:
            return
        with self.state.lock:
            gone = self.state.files.pop(got[0], None)
        self.answer(404 if gone is None else 204)

    def do_MKCOL(self):
        got = self.begin()
        if got is None:
            return
        parts = got[0]
        with self.state.lock:
            if parts in self.state.folders or parts in self.state.files:
                return self.answer(405)
            if parts[:-1] not in self.state.folders:
                return self.answer(409)
            self.state.folders.add(parts)
        self.answer(201)

    def do_PROPFIND(self):
        got = self.begin()
        if got is None:
            return
        parts = got[0]
        if self.headers.get("depth") != "1":
            return self.answer(403)
        with self.state.lock:
            if parts not in self.state.folders:
                return self.answer(404)
            inside = [(f, None) for f in self.state.folders if f[:-1] == parts and f != parts]
            inside += [(f, d) for f, d in self.state.files.items() if f[:-1] == parts]
        entries = [(parts, None)] + sorted(inside, key=lambda e: e[0])
        out = ['<?xml version="1.0" encoding="utf-8"?><d:multistatus xmlns:d="DAV:">']
        for path, data in entries:
            out.append(f"<d:response><d:href>{href_of(path, data is None)}</d:href><d:propstat><d:prop>")
            if data is None:
                out.append("<d:resourcetype><d:collection/></d:resourcetype>")
            else:
                tag = self.state.etag(data).replace('"', "&quot;")
                out.append(
                    f"<d:resourcetype/><d:getetag>{tag}</d:getetag>"
                    f"<d:getcontentlength>{len(data)}</d:getcontentlength>"
                )
            out.append("</d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>")
        out.append("</d:multistatus>")
        self.answer(207, "".join(out).encode(), [("Content-Type", "application/xml")])

    def control(self):
        if self.headers.get("origin") is not None:
            return self.answer(403)
        with self.state.lock:
            data = {
                "files": sorted("/".join(f) for f in self.state.files),
                "folders": sorted("/".join(f) for f in self.state.folders),
                "landed": self.state.landed,
            }
        self.answer(200, json.dumps(data).encode(), [("Content-Type", "application/json")])


def main():
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("--port", type=int, default=9334)
    parser.add_argument("--user", default="me")
    parser.add_argument("--password", default="mockpassword")
    parser.add_argument("--weak-etags", action="store_true")
    parser.add_argument("--ignore-conditions", action="store_true")
    args = parser.parse_args()
    Handler.state = State(args)
    server = ThreadingHTTPServer(("127.0.0.1", args.port), Handler)
    print(f"MOCK_DAV_PORT={server.server_address[1]}", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
