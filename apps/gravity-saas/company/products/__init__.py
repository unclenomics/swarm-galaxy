"""Company-scoped product setup routes using the company app's membership and CSRF checks."""

import json
from pathlib import Path

from flask import abort, jsonify, render_template, request, send_file

from company.store import new_id
from .schema import import_portable, load, normalize, portable, readiness

HERE = Path(__file__).resolve().parent


def register(app, db, membership):
    def owner(query, company):
        user, member = membership(query, company)
        if member["role"] != "owner":
            abort(403)
        return user, member

    def product(query, company, product_id):
        entry = query(
            "SELECT revision,settings FROM product_settings WHERE company=? AND id=?",
            (company, product_id),
        ).fetchone()
        if entry is None:
            abort(404)
        return entry

    @app.get("/product-setup/<asset>")
    def product_asset(asset):
        if asset not in ("wizard.js", "wizard.css"):
            abort(404)
        return send_file(HERE / asset)

    @app.get("/companies/<company>/products")
    def products(company):
        with db.transaction() as query:
            user, member = owner(query, company)
        return render_template("workspace.html", view="products", company=company, user=user, member=member)

    @app.get("/companies/<company>/products/data")
    def product_data(company):
        with db.transaction() as query:
            owner(query, company)
            entries = query(
                "SELECT id,revision,settings FROM product_settings WHERE company=? ORDER BY id",
                (company,),
            ).fetchall()
        return jsonify([
            dict(id=row["id"], revision=row["revision"], settings=json.loads(row["settings"]))
            for row in entries
        ])

    @app.get("/companies/<company>/products/<product_id>/export")
    def export_product(company, product_id):
        with db.transaction() as query:
            owner(query, company)
            data = json.loads(product(query, company, product_id)["settings"])
        response = jsonify(portable(data))
        response.headers["Content-Disposition"] = 'attachment; filename="product-settings-v1.json"'
        return response

    @app.post("/companies/<company>/products/data")
    def write_product(company):
        with db.transaction() as query:
            owner(query, company)
            action = request.form.get("action")
            product_id = request.form.get("id")
            try:
                if action == "duplicate":
                    original = product(query, company, product_id)
                    data = portable(json.loads(original["settings"]))["settings"]
                    product_id = None
                elif action == "import":
                    data = import_portable(request.form.get("settings"))
                    product_id = None
                elif action in ("validate", "save"):
                    data = normalize(load(request.form.get("settings")))
                else:
                    abort(400)
            except ValueError as error:
                return {"error": str(error)}, 400

            issues = readiness(data)
            if action == "validate":
                return {"issues": issues}

            encoded = json.dumps(data, ensure_ascii=False)
            if product_id:
                entry = product(query, company, product_id)
                if str(entry["revision"]) != request.form.get("revision"):
                    return {"error": "A newer copy was saved. Reopen it before making changes."}, 409
                revision = entry["revision"] + 1
                updated = query(
                    """UPDATE product_settings SET revision=?,settings=?
                       WHERE company=? AND id=? AND revision=?""",
                    (revision, encoded, company, product_id, entry["revision"]),
                )
                if not updated.rowcount:
                    return {"error": "A newer copy was saved. Reopen it before making changes."}, 409
            else:
                revision = 1
                product_id = new_id()
                query("INSERT INTO product_settings VALUES (?,?,?,?)",
                      (company, product_id, revision, encoded))
        return {"id": product_id, "revision": revision, "settings": data, "issues": issues}
