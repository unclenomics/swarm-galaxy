import os
from pathlib import Path
import re
import sqlite3
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from io import BytesIO
from tempfile import TemporaryDirectory
from urllib.parse import parse_qs, urlsplit
import unittest

from company.app import create_app, DEMO_ACCOUNTS
from company.identity import LocalIdentity
from company.store import Database, create_company

DEMO_ORIGIN = "http://127.0.0.1:18766"
HOSTED_ORIGIN = "https://ge-company-test.fly.dev"


class CompanyFlow(unittest.TestCase):
    def setUp(self):
        scratch = TemporaryDirectory()
        self.addCleanup(scratch.cleanup)
        self.path = Path(scratch.name) / "source.sqlite"
        self.db = Database(self.path, local=True)
        self.origin = DEMO_ORIGIN
        self.configure(local=True)

    def configure(self, *, local):
        self.db.migrate()
        self.db.migrate()
        self.alder = create_company(self.db, "Alder Works", "owner@alder.example")
        self.birch = create_company(self.db, "Birch Studio", "owner@birch.example")
        self.app = create_app(self.db, LocalIdentity(DEMO_ACCOUNTS), self.origin, "fixture-key", local=local)
        self.app.testing = True

    def get(self, client, path):
        response = client.get(path, base_url=self.origin)
        self.assertEqual(response.headers["Cache-Control"], "private, no-store")
        return response

    def post(self, client, path, data=None, origin=None):
        with client.session_transaction(base_url=self.origin) as state:
            csrf = state.get("csrf", "")
        response = client.post(
            path, base_url=self.origin, data={"csrf": csrf, **(data or {})},
            headers={"Origin": origin or self.origin},
        )
        self.assertEqual(response.headers["Cache-Control"], "private, no-store")
        return response

    def login(self, email):
        client = self.app.test_client()
        self.assertEqual(self.get(client, "/").status_code, 200)
        self.assertEqual(self.post(client, "/sign-in", {"email": email}).status_code, 200)
        self.assertEqual(self.post(client, "/verify", {"code": "999999"}).status_code, 400)
        result = self.post(client, "/verify", {"code": "024680"})
        self.assertEqual(result.status_code, 303)
        cookie = result.headers["Set-Cookie"]
        self.assertIn("HttpOnly", cookie)
        self.assertIn("SameSite=Lax", cookie)
        if self.origin == HOSTED_ORIGIN:
            self.assertIn("Secure", cookie)
            self.assertIn("__Host-ge_company=", cookie)
        return client

    def invitation(self, client, company):
        body = self.get(client, "/").get_data(as_text=True)
        return re.search(rf'/companies/{company}/invitations/[a-f0-9]+/accept', body).group()

    def onboard(self, email, company):
        client = self.login(email)
        path = self.invitation(client, company)
        self.assertEqual(self.post(client, path).status_code, 303)
        self.assertEqual(self.post(client, path).status_code, 404)
        return client

    def exercise(self):
        a, b = f"/companies/{self.alder}", f"/companies/{self.birch}"
        visitor = self.app.test_client()
        self.assertEqual(self.get(visitor, "/health").json, {"status": "ready"})
        for asset in ("/theme.css", "/company.css"):
            with self.get(visitor, asset) as response:
                self.assertEqual(response.status_code, 200)
        self.assertEqual(self.get(visitor, "/api/preferences").status_code, 404)
        self.assertEqual(self.get(visitor, a).status_code, 401)
        self.assertEqual(self.get(visitor, a + "/files/example").status_code, 401)
        self.assertEqual(self.post(visitor, a + "/jobs").status_code, 403)
        alder_owner = self.onboard("owner@alder.example", self.alder)
        birch_owner = self.onboard("owner@birch.example", self.birch)

        def invite(client, base, email, role):
            return self.post(client, base + "/invitations", {"email": email, "role": role})

        self.assertEqual(invite(alder_owner, a, "owen@alder.example", "operator").status_code, 303)
        self.assertEqual(invite(alder_owner, a, "vera@alder.example", "viewer").status_code, 303)
        self.assertEqual(invite(birch_owner, b, "riley@birch.example", "operator").status_code, 303)
        self.assertEqual(invite(alder_owner, a, "riley@birch.example", "owner").status_code, 400)
        riley = self.login("riley@birch.example")
        birch_invite = self.invitation(riley, self.birch)
        self.assertEqual(self.post(alder_owner, birch_invite).status_code, 404)
        self.assertEqual(self.post(riley, birch_invite.replace(self.birch, self.alder)).status_code, 404)
        self.assertEqual(self.post(riley, birch_invite).status_code, 303)
        operator = self.onboard("owen@alder.example", self.alder)
        viewer = self.onboard("vera@alder.example", self.alder)
        self.assertEqual(invite(operator, a, "riley@birch.example", "operator").status_code, 403)
        self.assertEqual(invite(viewer, a, "riley@birch.example", "operator").status_code, 403)
        self.assertEqual(invite(alder_owner, b, "vera@alder.example", "viewer").status_code, 404)
        self.assertEqual(invite(alder_owner, a, "vera@alder.example", "operator").status_code, 400)
        self.assertEqual(self.post(viewer, a + "/files").status_code, 403)
        self.assertEqual(self.post(viewer, a + "/jobs").status_code, 403)
        self.assertEqual(self.post(operator, a + "/jobs", origin="https://other.example").status_code, 403)

        for client, base, content in ((operator, a, b"alder private"), (riley, b, b"birch private")):
            self.assertEqual(self.post(client, base + "/files", {
                "file": (BytesIO(content), "shared.txt")
            }).status_code, 303)
        self.assertEqual(self.post(riley, b + "/files", {
            "file": (BytesIO(b"second"), "birch-only.txt")
        }).status_code, 303)
        for client, allowed, denied in ((operator, a, b), (riley, b, a)):
            self.assertEqual(self.get(client, denied).status_code, 404)
            self.assertEqual(self.post(client, denied + "/files").status_code, 404)
            self.assertEqual(self.post(client, denied + "/jobs").status_code, 404)
            self.assertEqual(self.post(client, allowed + "/jobs").status_code, 303)
            self.assertIn(b"Waiting for worker", self.get(client, allowed).data)
        self.assertNotIn(b"birch-only.txt", self.get(viewer, a).data)
        self.assertNotIn(b"owen@alder.example", self.get(birch_owner, b).data)
        self.assertNotIn(b"Alder Works", self.get(riley, "/").data)

        with ThreadPoolExecutor(max_workers=2) as workers:
            self.assertEqual(list(workers.map(lambda _: self.db.run_job(), range(2))), [True, True])
        self.assertFalse(self.db.run_job())
        alder_page = self.get(operator, a)
        self.assertIn(b"Finished", alder_page.data)
        self.assertIn(b"1 file(s)", alder_page.data)
        self.assertNotIn(b"2 file(s)", alder_page.data)
        self.assertIn(b"2 file(s)", self.get(riley, b).data)
        self.assertEqual(alder_page.data.count(b"File count finished"), 1)
        file_path = re.search(rb'href="(/companies/[^"]+/files/[^"]+)"', alder_page.data)[1].decode()
        response = self.get(viewer, file_path)
        self.assertEqual(response.data, b"alder private")
        self.assertIn("attachment", response.headers["Content-Disposition"])
        self.assertEqual(self.get(riley, file_path).status_code, 404)
        self.assertEqual(self.get(riley, file_path.replace(self.alder, self.birch)).status_code, 404)
        old_cookie = viewer.get_cookie("ge_company_demo" if self.origin == DEMO_ORIGIN else "__Host-ge_company",
                                       domain=urlsplit(self.origin).hostname)
        self.assertEqual(self.post(viewer, "/sign-out").status_code, 303)
        viewer.set_cookie(old_cookie.key, old_cookie.value, domain=urlsplit(self.origin).hostname,
                          secure=self.origin == HOSTED_ORIGIN)
        self.assertEqual(self.get(viewer, a).status_code, 401)
        return a, b, file_path

    def test_role_boundaries_worker_and_sqlite_restore(self):
        a, b, file = self.exercise()
        restored = self.path.with_name("restored.sqlite")
        with closing(sqlite3.connect(self.path)) as source, closing(sqlite3.connect(restored)) as target:
            source.backup(target)
        self.app = create_app(Database(restored, local=True), LocalIdentity(DEMO_ACCOUNTS),
                              self.origin, "new-restore-key", local=True)
        user = self.login("owen@alder.example")
        self.assertIn(b"1 file(s)", self.get(user, a).data)
        self.assertIn(b"File count finished", self.get(user, a).data)
        self.assertEqual(self.get(user, file).data, b"alder private")
        self.assertEqual(self.get(user, b).status_code, 404)


@unittest.skipUnless(os.environ.get("TEST_GE_POSTGRES"), "disposable PostgreSQL URL not supplied")
class PostgreSQLFlow(CompanyFlow):
    def setUp(self):
        target = os.environ["TEST_GE_POSTGRES"]
        endpoint = urlsplit(target)
        socket = parse_qs(endpoint.query).get("host", [""])[0]
        loopback = endpoint.hostname == "127.0.0.1" and not socket
        private_socket = endpoint.hostname is None and socket.startswith("/tmp/ge027-pg.")
        if not (loopback or private_socket) or not endpoint.path.startswith("/ge027_"):
            self.fail("Use a disposable loopback PostgreSQL database named ge027_*")
        self.db = Database(target)
        self.origin = HOSTED_ORIGIN
        self.configure(local=False)

    def test_role_boundaries_worker_and_sqlite_restore(self):
        self.exercise()
