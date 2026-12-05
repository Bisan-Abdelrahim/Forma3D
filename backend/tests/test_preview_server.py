import http.client
import json
import threading
import unittest
from http.server import ThreadingHTTPServer
from unittest.mock import patch

from backend import preview_server


class PreviewServerTests(unittest.TestCase):
    path = "/api/cad/preview"
    origin = "http://localhost:5173"

    @classmethod
    def setUpClass(cls):
        server = ThreadingHTTPServer(("127.0.0.1", 0), preview_server.PreviewHandler)
        cls.address = server.server_address
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        cls.addClassCleanup(server.server_close)
        cls.addClassCleanup(thread.join)
        cls.addClassCleanup(server.shutdown)

    def setUp(self):
        create_preview = patch.object(preview_server, "create_preview", autospec=True)
        self.create_preview = create_preview.start()
        self.addCleanup(create_preview.stop)

    def request(self, method, body=None, headers=None):
        connection = http.client.HTTPConnection(*self.address, timeout=3)
        try:
            connection.request(method, self.path, body=body, headers=headers or {})
            response = connection.getresponse()
            return response.status, response.headers, response.read()
        finally:
            connection.close()

    def post(self, data, **headers):
        return self.request(
            "POST", json.dumps(data), {"Content-Type": "application/json", **headers}
        )

    def assert_error(self, response, status):
        code, headers, body = response
        self.assertEqual(code, status)
        self.assertEqual(headers.get_content_type(), "application/json")
        self.assertIn("no-store", headers["Cache-Control"])
        self.assertIsInstance(json.loads(body)["error"], str)

    def test_verified_bytes_reach_browser_and_cli(self):
        self.create_preview.return_value = b"\x00verified mesh\xff"
        for origin in (self.origin, "http://127.0.0.1:5173", None):
            with self.subTest(origin=origin):
                headers = {"Origin": origin} if origin else {}
                code, reply_headers, body = self.post({"instruction": "fixture"}, **headers)
                self.assertEqual(code, 200)
                self.assertEqual(reply_headers.get_content_type(), "model/stl")
                self.assertIn("no-store", reply_headers["Cache-Control"])
                if origin:
                    self.assertEqual(reply_headers["Access-Control-Allow-Origin"], origin)
                self.assertEqual(body, self.create_preview.return_value)
                self.create_preview.assert_called_once_with("fixture", output_format="stl")
                self.create_preview.reset_mock()

    def test_mesh_json_content_negotiation(self):
        mesh_payload = {"format": "indexed-triangular-mesh", "units": "mm", "up_axis": "Z", "vertices": [], "triangles": []}
        self.create_preview.return_value = mesh_payload
        code, reply_headers, body = self.post(
            {"instruction": "fixture"},
            Origin=self.origin,
            Accept="application/vnd.forma3d.mesh+json",
        )
        self.assertEqual(code, 200)
        self.assertEqual(reply_headers.get_content_type(), "application/vnd.forma3d.mesh+json")
        self.assertEqual(json.loads(body), mesh_payload)
        self.create_preview.assert_called_once_with("fixture", output_format="mesh")

    def test_rejects_invalid_instructions_before_generation(self):
        invalid = [
            {}, [], {"instruction": 7}, {"instruction": "  "},
            {"instruction": "a" * 2001}, {"instruction": "fixture", "model": "override"},
        ]
        for data in invalid:
            with self.subTest(data=str(data)[:64]):
                self.assert_error(self.post(data), 400)
        self.create_preview.assert_not_called()

    def test_rejects_malformed_or_oversized_json_and_wrong_media(self):
        self.assert_error(self.request("POST", b"{", {"Content-Type": "application/json"}), 400)
        self.assert_error(self.request("POST", b"{}", {"Content-Type": "text/plain"}), 415)
        headers = {"Content-Type": "application/json", "Content-Length": "1000000000"}
        self.assert_error(self.request("POST", b"", headers), 413)
        self.create_preview.assert_not_called()

    def test_denies_other_origins_and_nonlocal_hosts(self):
        data = {"instruction": "fixture"}
        response = self.post(data, Origin="http://other.invalid")
        self.assert_error(response, 403)
        self.assertIsNone(response[1].get("Access-Control-Allow-Origin"))
        self.assert_error(self.post(data, Host=f"other.invalid:{self.address[1]}"), 403)
        self.create_preview.assert_not_called()

    def test_browser_preflight(self):
        code, headers, body = self.request("OPTIONS", headers={
            "Origin": self.origin,
            "Access-Control-Request-Method": "POST",
            "Access-Control-Request-Headers": "Content-Type",
        })
        self.assertEqual(code, 204)
        self.assertEqual(headers["Access-Control-Allow-Origin"], self.origin)
        self.assertIn("POST", headers["Access-Control-Allow-Methods"])
        self.assertIn("content-type", headers["Access-Control-Allow-Headers"].lower())
        self.assertEqual(body, b"")
        self.create_preview.assert_not_called()

    def test_reports_rejection_and_unavailability(self):
        for error, code in (
            (preview_server.PreviewRejected("unverified"), 422),
            (preview_server.PreviewUnavailable("offline"), 503),
        ):
            with self.subTest(code=code):
                self.create_preview.side_effect = error
                self.assert_error(self.post({"instruction": "fixture"}), code)
