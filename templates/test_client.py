import json
import threading
import unittest
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from urllib.parse import parse_qsl, urlsplit

from sdk import CLIENT_NAME, ApiError
from sdk.auth import authorize

CASES = json.loads(Path(__file__).with_name("fixtures.json").read_text(encoding="utf-8"))


class IntegrationTests(unittest.TestCase):
    def exercise(self, case, fail=False):
        recorded = {}

        class Handler(BaseHTTPRequestHandler):
            def handle_request(self):
                url = urlsplit(self.path)
                raw = self.rfile.read(int(self.headers.get("Content-Length", 0)))
                recorded.update(method=self.command, path=url.path,
                                query=sorted([k, v] for k, v in parse_qsl(url.query, keep_blank_values=True)),
                                headers=self.headers, body=json.loads(raw) if raw else None)
                self.send_response(401 if fail else case["status"])
                self.send_header("Content-Type", "application/json")
                self.end_headers()
                if not fail and not case["empty"]:
                    self.wfile.write(json.dumps(case["result"]).encode())

            do_GET = do_POST = do_PUT = do_DELETE = handle_request
            do_HEAD = do_PATCH = do_OPTIONS = handle_request

            def log_message(self, *args):
                pass

        with HTTPServer(("127.0.0.1", 0), Handler) as server:
            worker = threading.Thread(target=server.serve_forever, args=(0.01,), daemon=True)
            worker.start()
            try:
                client = CLIENT_NAME(base_url=f"http://127.0.0.1:{server.server_port}/v1",
                                     credentials=case["credentials"])
                method = getattr(client, case["operation"])
                args = [case["input"]] if case["input"] else []
                if fail:
                    with self.assertRaises(ApiError) as caught:
                        method(*args)
                    self.assertEqual(caught.exception.status, 401)
                    return
                result = method(*args)
            finally:
                server.shutdown()
                worker.join()
        self.assertEqual(result, case["result"])
        self.assertEqual(recorded["method"], case["method"])
        self.assertEqual(recorded["path"], case["path"])
        self.assertEqual(recorded["query"], sorted(case["query"]))
        self.assertEqual(recorded["body"], case["input"].get("body"))
        for key, value in case["headers"].items():
            self.assertEqual(recorded["headers"].get(key), value)

    def test_operations(self):
        for case in CASES:
            with self.subTest(operation=case["operation"]):
                self.exercise(case)

    def test_errors(self):
        self.exercise(CASES[0], fail=True)

    def test_anonymous_access_and_missing_credentials(self):
        for case in CASES:
            with self.subTest(operation=case["operation"]):
                headers, query = {}, []
                if [] in case["security"]:
                    authorize(case["security"], {}, headers, query)
                    self.assertEqual(headers, {})
                    self.assertEqual(query, [])
                else:
                    with self.assertRaisesRegex(ValueError, "Missing credentials"):
                        authorize(case["security"], {}, headers, query)


if __name__ == "__main__":
    unittest.main()
