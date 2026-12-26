import json
import re
from urllib.error import HTTPError, URLError
from urllib.request import build_opener, HTTPRedirectHandler, Request


def email_address(value):
    value = value.strip().lower()
    if len(value) > 254 or not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", value):
        raise ValueError("Enter a valid email address.")
    return value


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


class Supabase:
    def __init__(self, url, key):
        if not re.fullmatch(r"https://[a-z0-9]+\.supabase\.co", url) or not key.startswith("sb_publishable_"):
            raise ValueError("Use the dedicated Supabase project's HTTPS URL and publishable key.")
        self.url = url
        self.key = key

    def request(self, path, body):
        request = Request(
            self.url + "/auth/v1/" + path,
            data=json.dumps(body).encode(),
            headers={"apikey": self.key, "Content-Type": "application/json"},
        )
        try:
            with build_opener(NoRedirect).open(request, timeout=7) as response:
                return json.load(response)
        except HTTPError as error:
            if error.code in (400, 403, 422, 429):
                return {}
            raise ConnectionError("Sign-in provider unavailable") from error
        except (URLError, TimeoutError, ValueError) as error:
            raise ConnectionError("Sign-in provider unavailable") from error

    def send(self, email):
        self.request("otp", {"email": email, "create_user": False})

    def verify(self, email, code):
        result = self.request("verify", {"email": email, "token": code, "type": "email"})
        user = result.get("user") or {}
        if not user.get("email_confirmed_at") or user.get("email", "").lower() != email:
            return None
        if user.get("id") and isinstance(result.get("expires_in"), int):
            return user["id"], min(3600, result["expires_in"])
        return None


class LocalIdentity:
    def __init__(self, accounts):
        self.accounts = accounts

    def send(self, email):
        pass

    def verify(self, email, code):
        if email in self.accounts and code == "024680":
            return self.accounts[email], 3600
        return None
