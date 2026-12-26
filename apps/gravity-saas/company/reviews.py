"""Company-scoped review evidence, annotations and decisions."""
from hashlib import sha256
from io import BytesIO
import json
from pathlib import Path
import re
from urllib.parse import urlsplit

from flask import Blueprint, abort, redirect, render_template, request, send_file, url_for
from PIL import Image

from .store import new_id, now

CHUNK = 192 * 1024
LIMITS = {"screen": 12 * 1024**2, "detail": 12 * 1024**2, "clip": 40 * 1024**2}
FORMATS = {"PNG": "image/png", "JPEG": "image/jpeg", "WEBP": "image/webp"}
REVISION = re.compile(r"[0-9a-f]{7,64}")
DIGEST = re.compile(r"[0-9a-f]{64}")
TICKET = re.compile(r"[A-Z][A-Z0-9]{0,15}-[0-9]{1,12}")


def field(name, limit, *, optional=False):
    value = request.form.get(name, "").strip()
    if len(value) > limit or (not optional and not value):
        abort(400, description=f"Check the {name} field.")
    return value


def media_type(body, kind):
    if kind == "clip":
        if len(body) < 24 or body[4:8] != b"ftyp":
            abort(400, description="Choose an MP4 clip.")
        return "video/mp4", None
    try:
        with Image.open(BytesIO(body), formats=list(FORMATS)) as image:
            if image.width * image.height > 24_000_000 or image.is_animated:
                abort(400, description="Choose a still image up to 24 megapixels.")
            mime = FORMATS[image.format]
            image.thumbnail((420, 280))
            thumb = BytesIO()
            image.convert("RGB").save(thumb, "JPEG", quality=80)
            return mime, thumb.getvalue()
    except (OSError, ValueError, Image.DecompressionBombError):
        abort(400, description="Choose a valid PNG, JPEG or WebP image.")


def visible_assets(query, keys, generation):
    return query(
        """SELECT id,position,caption,device,kind,sample FROM review_assets
           WHERE company=? AND ticket=? AND added<=? AND (removed IS NULL OR removed>?)
           ORDER BY position""", (*keys, generation, generation),
    ).fetchall()


def item_for(query, keys, *, write=False):
    sql = ("UPDATE review_sets SET generation=generation WHERE company=? AND ticket=? RETURNING *"
           if write else "SELECT * FROM review_sets WHERE company=? AND ticket=?")
    item = query(sql, keys).fetchone()
    if item is None:
        abort(404)
    return item


def check_base(item):
    if request.form.get("base", type=int) != item["generation"]:
        abort(409, description="Evidence changed. Reload the current version before continuing.")


def add_version(query, keys, generation, revision):
    query("INSERT INTO review_versions VALUES (?,?,?,?,?)", (*keys, generation, revision, now()))
    query("UPDATE review_sets SET generation=? WHERE company=? AND ticket=?", (generation, *keys))


def register_reviews(app, db, membership):
    review = Blueprint("reviews", __name__)

    @review.errorhandler(400)
    @review.errorhandler(403)
    @review.errorhandler(404)
    @review.errorhandler(409)
    @review.errorhandler(413)
    def error_page(error):
        if request.headers.get("Accept") == "application/json":
            return {"error": error.description}, error.code
        return render_template("workspace.html", view="error", error=error.description), error.code

    @review.get("/review/<name>")
    def static_asset(name):
        if name not in {"gallery.css", "gallery.js"}:
            abort(404)
        return send_file(Path(__file__).with_name(name))

    def editor(query, company):
        user, member = membership(query, company)
        if member["role"] == "viewer":
            abort(403, description="Viewers can open evidence and read discussion. Ask an editor to make changes.")
        return user

    @review.get("/companies/<company>/reviews")
    def index(company):
        with db.transaction() as query:
            user, member = membership(query, company)
            sets = query(
                """SELECT r.ticket,r.title,d.outcome FROM review_sets r LEFT JOIN review_decisions d
                   ON d.company=r.company AND d.ticket=r.ticket AND d.generation=r.generation
                   WHERE r.company=? ORDER BY r.ticket""", (company,),
            ).fetchall()
        return render_template("workspace.html", view="reviews", company=company,
                               user=user, member=member, sets=sets)

    @review.post("/companies/<company>/reviews")
    def create(company):
        with db.transaction() as query:
            editor(query, company)
            ticket = field("ticket", 30).upper()
            title, source, revision = field("title", 120), field("source", 500), field("revision", 64)
            try:
                link = urlsplit(source)
                secure = link.scheme == "https" and link.hostname and not link.username
            except ValueError:
                secure = False
            if not secure or not TICKET.fullmatch(ticket) or not REVISION.fullmatch(revision):
                abort(400, description="Enter a ticket ID, a source ticket HTTPS link and a Git revision.")
            added = query(
                """INSERT INTO review_sets(company,ticket,title,source) VALUES (?,?,?,?)
                   ON CONFLICT DO NOTHING""", (company, ticket, title, source),
            ).rowcount
            if not added:
                abort(409, description="A gallery already exists for that ticket.")
            add_version(query, (company, ticket), 1, revision)
        return redirect(url_for("reviews.gallery", company=company, ticket=ticket), 303)

    @review.get("/companies/<company>/reviews/<ticket>")
    def gallery(company, ticket):
        keys = (company, ticket)
        with db.transaction() as query:
            user, member = membership(query, company)
            item = item_for(query, keys)
            current = item["generation"]
            versions = query(
                """SELECT v.generation,v.revision,d.outcome,d.note,d.author FROM review_versions v
                   LEFT JOIN review_decisions d ON d.company=v.company AND d.ticket=v.ticket
                   AND d.generation=v.generation WHERE v.company=? AND v.ticket=?
                   AND v.generation<=? ORDER BY v.generation DESC""", (*keys, current),
            ).fetchall()
            by_generation = {row["generation"]: row for row in versions}
            generation = request.args.get("v", current, type=int)
            version = by_generation.get(generation)
            baseline = by_generation.get(request.args.get("compare", type=int))
            if version is None:
                abort(404)
            assets = visible_assets(query, keys, generation)
            selected = request.args.get("asset")
            active = next((asset for asset in assets if asset["id"] == selected), assets[0] if assets else None)
            side_id = request.args.get("side")
            side = next((asset for asset in assets if asset["id"] == side_id), None)
            if baseline and active:
                before = visible_assets(query, keys, baseline["generation"])
                side = next((asset for asset in before if asset["position"] == active["position"]), None)
            comments = {}
            if active:
                rows = query(
                    """SELECT p.id,p.x,p.y,c.author,c.body FROM review_pins p JOIN review_comments c
                       ON c.company=p.company AND c.ticket=p.ticket AND c.asset=p.asset AND c.pin=p.id
                       WHERE p.company=? AND p.ticket=? AND p.asset=? ORDER BY p.created,p.id,c.created,c.id""",
                    (*keys, active["id"]),
                ).fetchall()
                for row in rows:
                    comments.setdefault(row["id"], {"x": row["x"], "y": row["y"], "entries": []})["entries"].append(row)
            uploads = []
            can_edit = member["role"] != "viewer"
            if can_edit and generation == current:
                rows = query(
                    """SELECT id,received,size,metadata,base FROM review_uploads
                       WHERE company=? AND ticket=? AND subject=? AND updated>? ORDER BY updated DESC""",
                    (*keys, user["subject"], now() - 86400),
                ).fetchall()
                uploads = [{**dict(row), "caption": json.loads(row["metadata"])["caption"]} for row in rows]
        return render_template(
            "workspace.html", view="gallery", company=company, user=user, member=member,
            item=item, version=version, versions=versions, assets=assets, active=active,
            baseline=baseline, side=side, comments=comments, uploads=uploads,
            editor=can_edit, latest=generation == current,
        )

    @review.get("/companies/<company>/reviews/<ticket>/media/<asset>")
    def media(company, ticket, asset):
        thumb = request.args.get("thumb") == "1"
        column = "thumb" if thumb else "body"
        with db.transaction() as query:
            membership(query, company)
            row = query(f"SELECT mime,{column} AS data FROM review_assets WHERE company=? AND ticket=? AND id=?",
                        (company, ticket, asset)).fetchone()
            if row is None or row["data"] is None:
                abort(404)
        return send_file(BytesIO(row["data"]), mimetype="image/jpeg" if thumb else row["mime"],
                         conditional=True, etag=False)

    @review.post("/companies/<company>/reviews/<ticket>/decision")
    def decision(company, ticket):
        keys = (company, ticket)
        with db.transaction() as query:
            user = editor(query, company)
            item = item_for(query, keys, write=True)
            check_base(item)
            generation = item["generation"]
            outcome = request.form.get("outcome")
            if outcome not in {"Approved", "Changes requested"} or not visible_assets(query, keys, generation):
                abort(400, description="Choose a decision for a version with evidence.")
            note = field("note", 500, optional=outcome == "Approved")
            added = query("INSERT INTO review_decisions VALUES (?,?,?,?,?,?) ON CONFLICT DO NOTHING",
                          (*keys, generation, outcome, note, user["email"])).rowcount
            if not added:
                abort(409, description="A decision was already recorded for this version. Reload to see it.")
        return {"saved": True}

    @review.post("/companies/<company>/reviews/<ticket>/media/<asset>/comments")
    def comment(company, ticket, asset):
        keys = (company, ticket, asset)
        with db.transaction() as query:
            user = editor(query, company)
            item_for(query, keys[:2], write=True)
            row = query("SELECT kind FROM review_assets WHERE company=? AND ticket=? AND id=?", keys).fetchone()
            if row is None or row["kind"] == "clip":
                abort(404)
            body = field("comment", 1000)
            pin = request.form.get("pin")
            if pin:
                row = query("SELECT id FROM review_pins WHERE company=? AND ticket=? AND asset=? AND id=?",
                            (*keys, pin)).fetchone()
                if row is None:
                    abort(404)
            else:
                x, y = (request.form.get(axis, type=float) for axis in ("x", "y"))
                if x is None or y is None or not (0 <= x <= 100 and 0 <= y <= 100):
                    abort(400, description="Choose a point on the screenshot.")
                pin = new_id()
                query("INSERT INTO review_pins VALUES (?,?,?,?,?,?,?)", (*keys, pin, x, y, now()))
            query("INSERT INTO review_comments VALUES (?,?,?,?,?,?,?,?)",
                  (*keys, pin, new_id(), user["email"], body, now()))
        return {"saved": True}

    @review.post("/companies/<company>/reviews/<ticket>/uploads")
    def start_upload(company, ticket):
        keys = (company, ticket)
        with db.transaction() as query:
            user = editor(query, company)
            item = item_for(query, keys, write=True)
            check_base(item)
            meta = {key: field(key, limit) for key, limit in (("caption", 200), ("device", 80), ("revision", 64))}
            kind, fingerprint = request.form.get("kind"), request.form.get("digest", "")
            size = request.form.get("size", 0, type=int)
            if kind not in LIMITS or not 0 < size <= LIMITS[kind] or not REVISION.fullmatch(meta["revision"]) or not DIGEST.fullmatch(fingerprint):
                abort(400, description="Check the format, size and revision. Images can be 12 MiB and clips 40 MiB.")
            replace = request.form.get("replace", "")
            if replace:
                row = query("SELECT kind FROM review_assets WHERE company=? AND ticket=? AND id=? AND removed IS NULL",
                            (*keys, replace)).fetchone()
                if row is None or (row["kind"] == "clip") != (kind == "clip"):
                    abort(400, description="Choose a current attachment of the same media type.")
            query("DELETE FROM review_uploads WHERE company=? AND ticket=? AND updated<=?", (*keys, now() - 86400))
            count = query("SELECT COUNT(*) AS n FROM review_uploads WHERE company=? AND ticket=?", keys).fetchone()["n"]
            if count >= 12:
                abort(409, description="There are 12 unfinished uploads. Finish or discard one first.")
            meta.update(kind=kind, sample=int(request.form.get("sample") == "on"), replace=replace)
            upload = new_id()
            query(
                """INSERT INTO review_uploads(company,ticket,id,subject,updated,base,size,digest,metadata)
                   VALUES (?,?,?,?,?,?,?,?,?)""",
                (*keys, upload, user["subject"], now(), item["generation"], size, fingerprint, json.dumps(meta)),
            )
        return {"id": upload, "received": 0, "chunk": CHUNK}

    @review.post("/companies/<company>/reviews/<ticket>/uploads/<upload>/<action>")
    def upload_action(company, ticket, upload, action):
        keys = (company, ticket, upload)
        with db.transaction() as query:
            user = editor(query, company)
            item = item_for(query, keys[:2], write=True)
            row = query(
                """SELECT * FROM review_uploads WHERE company=? AND ticket=? AND id=? AND subject=? AND updated>?""",
                (*keys, user["subject"], now() - 86400),
            ).fetchone()
            if row is None:
                # A dropped finish response may be retried without duplicating an attachment.
                if action == "finish" and query(
                    "SELECT id FROM review_assets WHERE company=? AND ticket=? AND id=?", keys,
                ).fetchone():
                    return {"url": url_for("reviews.gallery", company=company, ticket=ticket, asset=upload)}
                abort(404, description="This upload is missing or expired. Reload to start again.")
            if action == "discard":
                query("DELETE FROM review_uploads WHERE company=? AND ticket=? AND id=?", keys)
                return {"discarded": True}
            if row["base"] != item["generation"]:
                abort(409, description="Evidence changed while this upload was pending. Discard it and start on the current version.")
            received = row["received"]
            if action == "resume":
                if request.form.get("digest") != row["digest"]:
                    abort(400, description="Choose the exact file used to start this upload.")
                return {"id": upload, "received": received, "chunk": CHUNK}
            if action == "chunk":
                contents = request.files.get("chunk")
                data = contents.read(CHUNK + 1) if contents else b""
                if request.form.get("offset", type=int) != received or not 0 < len(data) <= min(CHUNK, row["size"] - received):
                    abort(409, description="The saved position changed. Resume to pick up from that position.")
                query("INSERT INTO review_chunks VALUES (?,?,?,?,?)", (*keys, received, data))
                received += len(data)
                query("UPDATE review_uploads SET received=?,updated=? WHERE company=? AND ticket=? AND id=?",
                      (received, now(), *keys))
                return {"received": received}
            if action != "finish":
                abort(404)
            finish_upload(query, keys, row)
        return {"url": url_for("reviews.gallery", company=company, ticket=ticket, asset=upload)}

    app.register_blueprint(review)


def finish_upload(query, keys, row):
    company, ticket, upload = keys
    if row["received"] != row["size"]:
        abort(409, description="Resume the upload before attaching this file.")
    parts = query("SELECT body FROM review_chunks WHERE company=? AND ticket=? AND upload=? ORDER BY start_at", keys)
    body = b"".join(part["body"] for part in parts)
    if sha256(body).hexdigest() != row["digest"]:
        abort(409, description="The saved file did not match. Discard it and upload the file again.")
    meta = json.loads(row["metadata"])
    mime, thumb = media_type(body, meta["kind"])
    total = query("SELECT COUNT(*) AS n, COALESCE(SUM(LENGTH(body)),0) AS bytes FROM review_assets WHERE company=? AND ticket=?",
                  (company, ticket)).fetchone()
    if total["n"] >= 250 or total["bytes"] + len(body) > 1024**3:
        abort(409, description="This review reached its evidence limit of 250 attachments or 1 GiB, including history.")
    generation = row["base"] + 1
    add_version(query, keys[:2], generation, meta["revision"])
    if meta["replace"]:
        position = query("UPDATE review_assets SET removed=? WHERE company=? AND ticket=? AND id=? RETURNING position",
                         (generation, company, ticket, meta["replace"])).fetchone()["position"]
    else:
        position = query("SELECT COALESCE(MAX(position),0)+1 AS next FROM review_assets WHERE company=? AND ticket=?",
                         keys[:2]).fetchone()["next"]
    query("INSERT INTO review_assets VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
          (*keys, generation, None, position, meta["caption"], meta["device"], meta["kind"],
           meta["sample"], mime, row["digest"], body, thumb))
    query("DELETE FROM review_uploads WHERE company=? AND ticket=? AND id=?", keys)
