"""Invite-only company workspace. Run from apps/gravity-saas."""
import argparse
import hashlib
import hmac
import os
from io import BytesIO
from pathlib import Path
import re
import secrets
from time import sleep
from urllib.parse import urlsplit

from flask import (
    Flask, abort, redirect, render_template, request, send_file, session, url_for,
)

from .reviews import register_reviews
from .identity import LocalIdentity, Supabase, email_address
from .store import Database, create_company, event, invite, new_id, now

DEMO_ACCOUNTS = {
    "owner@alder.example": "alder-owner", "owen@alder.example": "alder-operator",
    "vera@alder.example": "alder-viewer", "owner@birch.example": "birch-owner",
    "riley@birch.example": "birch-operator",
}
ID = re.compile(r"[0-9a-f]{32}")
STYLES = Path(__file__).resolve().parents[1] / "styles.css"


def digest(value):
    return hashlib.sha256(value.encode()).hexdigest()


def create_app(db, identity, origin, secret, *, local=False):
    parsed = urlsplit(origin)
    if not parsed.netloc or parsed.path or parsed.query or parsed.fragment or parsed.username:
        raise ValueError("Set the exact company workspace origin.")
    if local:
        if parsed.scheme != "http" or parsed.hostname != "127.0.0.1" or not db.local:
            raise ValueError("Demo identity requires the loopback SQLite preview.")
    elif parsed.scheme != "https" or not parsed.hostname.endswith(".fly.dev") or db.local:
        raise ValueError("The hosted workspace requires HTTPS on its dedicated Fly app and PostgreSQL.")

    app = Flask(__name__, static_folder=None)
    app.config.update(
        SECRET_KEY=secret,
        SESSION_COOKIE_NAME="ge_company_demo" if local else "__Host-ge_company",
        SESSION_COOKIE_HTTPONLY=True,
        SESSION_COOKIE_SAMESITE="Lax",
        SESSION_COOKIE_SECURE=not local,
        MAX_CONTENT_LENGTH=270_000,
        MAX_FORM_MEMORY_SIZE=32_768,
        MAX_FORM_PARTS=8,
        TRUSTED_HOSTS=[parsed.netloc],
    )

    @app.before_request
    def check_request():
        if request.host != parsed.netloc:
            abort(400)
        if request.method == "POST":
            if request.endpoint == "reviews.start_upload":
                request.max_form_parts = 12
            if request.endpoint == "reviews.upload_action" and request.view_args.get("action") == "chunk":
                request.max_form_memory_size = 100_000
            expected = session.get("csrf", "")
            if request.headers.get("Origin") != origin or not expected:
                abort(403)
            if not hmac.compare_digest(expected.encode(), request.form.get("csrf", "").encode()):
                abort(403)

    @app.after_request
    def response_headers(response):
        gallery_policy = ""
        if request.blueprint == "reviews":
            gallery_policy = "script-src 'self'; img-src 'self'; media-src 'self'; connect-src 'self'; "
        response.headers.update({
            "Cache-Control": "private, no-store",
            "Content-Security-Policy": "default-src 'none'; style-src 'self'; "
            + gallery_policy + "form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
            "X-Content-Type-Options": "nosniff",
            "Referrer-Policy": "same-origin",
        })
        return response

    @app.context_processor
    def template_config():
        return {"csrf": lambda: session.setdefault("csrf", secrets.token_urlsafe(24)), "local": local}

    def page(view, status=200, **context):
        return render_template("workspace.html", view=view, **context), status

    def current(query):
        token = session.get("sid")
        if token:
            return query(
                "SELECT subject,email FROM sessions WHERE digest=? AND expires>?", (digest(token), now())
            ).fetchone()
        return None

    def membership(query, company):
        user = current(query)
        if not user:
            abort(401)
        if not ID.fullmatch(company):
            abort(404)
        member = query(
            """SELECT companies.name, members.role FROM members JOIN companies ON companies.id=members.company
               WHERE members.company=? AND members.subject=?""",
            (company, user["subject"]),
        ).fetchone()
        if member is None:
            abort(404)
        return user, member

    @app.get("/health")
    def health():
        with db.transaction() as query:
            query("SELECT id FROM companies LIMIT 0")
        return {"status": "ready"}

    @app.get("/theme.css")
    def theme():
        return send_file(STYLES, mimetype="text/css")

    @app.get("/company.css")
    def company_style():
        return send_file(Path(__file__).with_name("company.css"), mimetype="text/css")

    @app.get("/")
    def home():
        with db.transaction() as query:
            user = current(query)
            if user is None:
                return page("signin")
            companies = query(
                """SELECT companies.id,companies.name,members.role FROM members
                   JOIN companies ON companies.id=members.company WHERE subject=? ORDER BY companies.name""",
                (user["subject"],),
            ).fetchall()
            pending = query(
                """SELECT companies.name, invitations.company, invitations.id, invitations.role
                   FROM invitations JOIN companies ON companies.id=invitations.company
                   WHERE email=? AND accepted IS NULL AND expires>? ORDER BY companies.name""",
                (user["email"], now()),
            ).fetchall()
        return page("home", user=user, companies=companies, pending=pending)

    @app.post("/sign-in")
    def sign_in():
        with db.transaction() as query:
            if current(query):
                return redirect(url_for("home"), 303)
        session.pop("sid", None)
        try:
            email = email_address(request.form.get("email", ""))
            identity.send(email)
        except ValueError:
            return page("signin", 400, error="Enter a valid email address.")
        except ConnectionError:
            return page("signin", 503, error="Sign-in is unavailable. Try again shortly.")
        session["pending"] = email
        return page("verify", email=email)

    @app.post("/verify")
    def verify():
        email = session.get("pending")
        if not email:
            return redirect(url_for("home"), 303)
        code = request.form.get("code", "").strip()
        try:
            result = identity.verify(email, code) if re.fullmatch(r"[0-9]{6,10}", code) else None
        except ConnectionError:
            return page("verify", 503, email=email, error="Sign-in is unavailable. Try again shortly.")
        if not result or result[1] <= 0:
            return page("verify", 400, email=email, error="That code did not work. Check it or request a new one.")
        sid = secrets.token_urlsafe(32)
        with db.transaction() as query:
            query("DELETE FROM sessions WHERE expires<=?", (now(),))
            query(
                "INSERT INTO sessions(digest,subject,email,expires) VALUES (?,?,?,?)",
                (digest(sid), result[0], email, now() + result[1]),
            )
        session.clear()
        session["sid"] = sid
        return redirect(url_for("home"), 303)

    @app.post("/sign-out")
    def sign_out():
        token = session.get("sid")
        if token:
            with db.transaction() as query:
                query("DELETE FROM sessions WHERE digest=?", (digest(token),))
        session.clear()
        return redirect(url_for("home"), 303)

    @app.post("/companies/<company>/invitations/<invitation>/accept")
    def accept(company, invitation):
        with db.transaction() as query:
            user = current(query)
            if not user:
                abort(401)
            row = query(
                """UPDATE invitations SET accepted=?
                   WHERE company=? AND id=? AND email=? AND expires>? AND accepted IS NULL
                   RETURNING role""",
                (now(), company, invitation, user["email"], now()),
            ).fetchone()
            if row is None:
                abort(404)
            added = query(
                """INSERT INTO members(company,subject,email,role) VALUES (?,?,?,?)
                   ON CONFLICT DO NOTHING""",
                (company, user["subject"], user["email"], row["role"]),
            ).rowcount
            if not added:
                abort(409)
            event(query, company, "A member joined the workspace")
        return redirect(url_for("workspace", company=company), 303)

    def workspace_page(query, company, user, member, error=None, status=200):
        def rows(sql):
            return query(sql, (company,)).fetchall()

        return page(
            "company", status, company=company, user=user, member=member, error=error,
            files=rows("SELECT id,name FROM files WHERE company=? ORDER BY name LIMIT 100"),
            events=rows("SELECT message FROM events WHERE company=? ORDER BY created DESC,id DESC LIMIT 25"),
            jobs=rows("SELECT completed,file_count FROM jobs WHERE company=? ORDER BY created DESC,id DESC LIMIT 25"),
            current_time=now(),
            pending=rows("SELECT email,role,accepted,expires FROM invitations WHERE company=? ORDER BY email LIMIT 100")
            if member["role"] == "owner" else [],
        )

    @app.get("/companies/<company>")
    def workspace(company):
        with db.transaction() as query:
            return workspace_page(query, company, *membership(query, company))

    @app.post("/companies/<company>/invitations")
    def invitations(company):
        with db.transaction() as query:
            user, member = membership(query, company)
            if member["role"] != "owner":
                abort(403)
            role = request.form.get("role")
            try:
                email = email_address(request.form.get("email", ""))
                if role not in ("operator", "viewer"):
                    raise ValueError("Choose an operator or viewer role.")
                if not invite(query, company, email, role):
                    raise ValueError("That email has already joined this company.")
                event(query, company, "An owner created an invitation")
            except ValueError as error:
                return workspace_page(query, company, user, member, str(error), 400)
        return redirect(url_for("workspace", company=company), 303)

    @app.post("/companies/<company>/files")
    def upload(company):
        with db.transaction() as query:
            user, member = membership(query, company)
            if member["role"] == "viewer":
                abort(403)
            file = request.files.get("file")
            name = file.filename if file else ""
            data = file.read(262_145) if file else b""
            if not re.fullmatch(r"[\w .-]{1,100}", name) or name in (".", "..") or not 0 < len(data) <= 262_144:
                return workspace_page(query, company, user, member, "Choose a file up to 256 KB with a simple name.", 400)
            query("INSERT INTO files(company,id,name,data) VALUES (?,?,?,?)", (company, new_id(), name, data))
            event(query, company, "A file was uploaded")
        return redirect(url_for("workspace", company=company), 303)

    @app.get("/companies/<company>/files/<file_id>")
    def download(company, file_id):
        with db.transaction() as query:
            membership(query, company)
            file = query("SELECT name,data FROM files WHERE company=? AND id=?", (company, file_id)).fetchone()
            if file is None:
                abort(404)
        return send_file(BytesIO(file["data"]), mimetype="application/octet-stream",
                         as_attachment=True, download_name=file["name"])

    @app.post("/companies/<company>/jobs")
    def queue_job(company):
        with db.transaction() as query:
            user, member = membership(query, company)
            if member["role"] == "viewer":
                abort(403)
            query("INSERT INTO jobs(company,id,requested_by,created) VALUES (?,?,?,?)",
                  (company, new_id(), user["subject"], now()))
            event(query, company, "A file count was requested")
        return redirect(url_for("workspace", company=company), 303)

    @app.errorhandler(401)
    @app.errorhandler(403)
    @app.errorhandler(404)
    @app.errorhandler(409)
    @app.errorhandler(413)
    def error_page(error):
        messages = {
            401: "Sign in to open this workspace.",
            403: "This action is unavailable for your account.",
            404: "This workspace or item is unavailable.",
            409: "This invitation could not be accepted. Ask the company owner for help.",
            413: "That upload is too large. Choose a file up to 256 KB.",
        }
        return page("error", error.code, error=messages[error.code])

    register_reviews(app, db, membership)
    return app


def hosted_db():
    url = os.environ["DATABASE_URL"]
    if urlsplit(url).scheme not in ("postgres", "postgresql"):
        raise ValueError("Use the dedicated company workspace PostgreSQL database.")
    return Database(url)


def hosted():
    secret = os.environ["GE_COMPANY_SESSION_KEY"]
    if len(secret) < 40:
        raise ValueError("Use a generated session key of at least 40 characters.")
    return create_app(
        hosted_db(), Supabase(os.environ["GE_SUPABASE_URL"], os.environ["GE_SUPABASE_KEY"]),
        os.environ["GE_COMPANY_ORIGIN"], secret,
    )


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    demo = commands.add_parser("demo")
    demo.add_argument("--db", type=Path, required=True)
    demo.add_argument("--port", type=int, default=18766)
    commands.add_parser("migrate")
    commands.add_parser("worker")
    provision = commands.add_parser("provision")
    provision.add_argument("name")
    provision.add_argument("owner")
    args = parser.parse_args()

    if args.command == "demo":
        if not args.db.is_absolute() or args.db.exists() or not args.db.parent.is_dir():
            parser.error("Choose a fresh absolute database path in an existing scratch folder.")
        with args.db.open("xb"):
            pass
        db = Database(args.db, local=True)
        db.migrate()
        create_company(db, "Alder Works", "owner@alder.example")
        create_company(db, "Birch Studio", "owner@birch.example")
        app = create_app(db, LocalIdentity(DEMO_ACCOUNTS), f"http://127.0.0.1:{args.port}",
                         secrets.token_hex(32), local=True)
        app.run(host="127.0.0.1", port=args.port)
    elif args.command == "migrate":
        hosted_db().migrate()
    elif args.command == "provision":
        name = args.name.strip()
        if not 1 <= len(name) <= 100:
            parser.error("Enter a company name of 1 to 100 characters.")
        print(create_company(hosted_db(), name, email_address(args.owner)))
    else:
        db = hosted_db()
        while True:
            if not db.run_job():
                sleep(2)


if __name__ == "__main__":
    main()
