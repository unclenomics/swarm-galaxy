"""Product settings schema. These values describe setup and never execute work."""

import json
import re
from pathlib import PurePosixPath, PureWindowsPath

VERSION = 1
LIMIT = 8
DESTINATIONS = ("review", "archive")
COLLECTIONS = {
    "aliases": ("Path alias", {}),
    "machines": ("Machine", {}),
    "repositories": ("Repository", {"alias": "aliases", "ref": "text"}),
    "pools": ("Resource pool", {"slots": "slots"}),
    "destinations": ("Destination", {"kind": "destination"}),
    "environments": ("Environment", {
        "machine": "machines", "pool": "pools", "destination": "destinations",
        "overridePool": "pools", "overrideDestination": "destinations", "overrideRef": "text",
    }),
}
OPTIONAL = {"overridePool", "overrideDestination"}
ROOT = {"workspace", "name", "campaign", "kind", "bindings", *COLLECTIONS}


def check(condition, message):
    if not condition:
        raise ValueError(message)


def load(raw):
    check(isinstance(raw, str) and len(raw) <= 24_000, "Settings must be under 24,000 characters.")
    try:
        return json.loads(raw)
    except (ValueError, RecursionError):
        raise ValueError("Choose a valid JSON settings file.") from None


def shape(value, keys):
    check(type(value) is dict and value.keys() == set(keys), "The settings have unexpected or missing fields.")


def label(value, field, *, required=False, limit=72):
    check(isinstance(value, str) and len(value) <= limit and all(c.isprintable() for c in value),
          f"{field} must be plain text up to {limit} characters.")
    check(not required or value.strip(), f"Enter a {field.lower()}.")
    return value.strip()


def path_value(value):
    value = label(value, "Checkout path", limit=180)
    if not value:
        return ""
    windows = PureWindowsPath(value)
    path = windows if re.match(r"^[A-Za-z]:[\\/]", value) else PurePosixPath(value)
    check(path.is_absolute() and ".." not in path.parts and not value.startswith(("//", "\\\\")),
          "Use an absolute local checkout path without parent segments.")
    return value


def normalize(data):
    shape(data, ROOT)
    result = {field: label(data[field], field.capitalize(), required=field != "campaign")
              for field in ("workspace", "name", "campaign")}
    check(data["kind"] in ("code", "media"), "Choose a code or media product.")
    result["kind"] = data["kind"]
    ids = {}
    for collection, (title, fields) in COLLECTIONS.items():
        rows = data[collection]
        check(type(rows) is list and len(rows) <= LIMIT, f"Use up to {LIMIT} entries for {collection}.")
        ids[collection] = set()
        result[collection] = []
        for row in rows:
            shape(row, ("id", "name", *fields))
            key = row["id"]
            check(type(key) is int and 1 <= key <= 100_000 and key not in ids[collection],
                  f"Each {title.lower()} needs a unique row number.")
            ids[collection].add(key)
            item = {"id": key, "name": label(row["name"], title, required=True)}
            for field, rule in fields.items():
                value = row[field]
                if rule == "text":
                    value = label(value, "Source ref", limit=120)
                elif rule == "slots":
                    check(type(value) is int and 1 <= value <= 64, "A resource pool needs 1 to 64 slots.")
                elif rule == "destination":
                    check(value in DESTINATIONS, "Choose a listed destination type.")
                else:
                    check((field in OPTIONAL and value is None) or
                          (type(value) is int and value in ids[rule]),
                          f"Choose a listed {rule.removesuffix('s')} for {item['name']}.")
                item[field] = value
            result[collection].append(item)

    check(result["kind"] != "media" or not result["repositories"], "Media products do not use repositories.")
    bindings = data["bindings"]
    check(type(bindings) is list and len(bindings) <= LIMIT ** 2, "There are too many checkout bindings.")
    result["bindings"] = []
    pairs = set()
    for entry in bindings:
        shape(entry, ("machine", "alias", "path"))
        machine, alias = entry["machine"], entry["alias"]
        check(type(machine) is int and machine in ids["machines"]
              and type(alias) is int and alias in ids["aliases"], "A binding refers to a missing machine or alias.")
        check((machine, alias) not in pairs, "Each machine and alias can have only one binding.")
        pairs.add((machine, alias))
        if path := path_value(entry["path"]):
            result["bindings"].append({"machine": machine, "alias": alias, "path": path})
    return result


def readiness(data):
    issues = []
    if not data["environments"]:
        issues.append({"step": 3, "message": "Add an environment for this product."})
    repositories = data["repositories"]
    if data["kind"] == "code" and not repositories:
        issues.append({"step": 1, "message": "Add a repository for this code product."})
    for row in repositories:
        if not row["ref"]:
            issues.append({"step": 1, "message": f"{row['name']} needs a source ref."})
    bound = {(row["machine"], row["alias"]) for row in data["bindings"]}
    used = ({row["alias"] for row in repositories} if data["kind"] == "code"
            else {row["id"] for row in data["aliases"]})
    for machine in data["machines"]:
        for alias in data["aliases"]:
            if alias["id"] in used and (machine["id"], alias["id"]) not in bound:
                issues.append({"step": 2, "message": f"{machine['name']} needs a path for {alias['name']}."})
    return issues


def portable(data):
    """Export topology only. No arbitrary text, identifiers or bindings cross companies."""
    maps = {key: {row["id"]: i for i, row in enumerate(data[key], 1)} for key in COLLECTIONS}
    settings = {
        "workspace": "Workspace", "name": "Product", "campaign": "Campaign" if data["campaign"] else "",
        "kind": data["kind"], "bindings": [],
    }
    for collection, (title, fields) in COLLECTIONS.items():
        entries = settings[collection] = []
        for index, row in enumerate(data[collection], 1):
            entry = {"id": index, "name": f"{title} {index}"}
            for field, rule in fields.items():
                value = row[field]
                if rule == "text":
                    value = ""
                elif rule in maps and value is not None:
                    value = maps[rule][value]
                entry[field] = value
            entries.append(entry)
    return {"version": VERSION, "settings": settings}


def import_portable(raw):
    document = load(raw)
    shape(document, ("version", "settings"))
    check(type(document["version"]) is int and document["version"] == VERSION,
          "This settings version is unsupported.")
    data = normalize(document["settings"])
    check(document == portable(data), "Choose a portable export. It must exclude private names, refs and paths.")
    return data
