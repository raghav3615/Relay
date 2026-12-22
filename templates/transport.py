import json
import re
from typing import Any
from urllib.error import HTTPError
from urllib.parse import quote, urlencode, urlsplit
from urllib.request import Request, build_opener, HTTPRedirectHandler, ProxyHandler

from .auth import Credentials, authorize


class ApiError(Exception):
    def __init__(self, status: int, data: Any):
        super().__init__(f"HTTP {status}")
        self.status = status
        self.data = data


class _NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args: Any, **kwargs: Any) -> None:
        return None


def _string(value: Any) -> str:
    return str(value).lower() if isinstance(value, bool) else str(value)


class Transport:
    def __init__(self, base_url: str, credentials: Credentials, timeout: float):
        url = urlsplit(base_url)
        if (url.scheme not in ("http", "https") or not url.hostname or
                url.username is not None or url.query or url.fragment):
            raise ValueError("Provide an absolute HTTP(S) base URL without credentials, query or fragment")
        self.base = base_url.rstrip("/")
        self.credentials = credentials
        self.timeout = timeout
        self.opener = build_opener(ProxyHandler({}), _NoRedirect())

    def request(self, op: dict[str, Any], params: Any = None) -> Any:
        params = params or {}
        for group, key in op.get("required", []):
            if ("body" not in params if group == "body" else params.get(group, {}).get(key) is None):
                raise ValueError(f"Missing {group} {key}")

        def encode(match: re.Match[str]) -> str:
            value = _string(params["path"][match[1]])
            if value in ("", ".", ".."):
                raise ValueError("Invalid path value")
            return quote(value, safe="~!*'()")

        path = re.sub(r"\{([^}]+)\}", encode, op["path"])
        query: list[tuple[str, str]] = []
        for key, value in params.get("query", {}).items():
            if value is None:
                continue
            if isinstance(value, list) and key in op.get("join", []):
                value = ",".join(map(_string, value))
            for item in value if isinstance(value, list) else [value]:
                query.append((key, _string(item)))
        headers = {"Accept": "application/json"}
        headers.update({k: _string(v) for k, v in params.get("headers", {}).items() if v is not None})
        body = None
        if "body" in params and "contentType" in op:
            body = json.dumps(params["body"]).encode()
            headers["Content-Type"] = op["contentType"]
        authorize(op["security"], self.credentials, headers, query)
        url = self.base + path + ("?" + urlencode(query) if query else "")
        request = Request(url, data=body, headers=headers, method=op["method"])
        try:
            with self.opener.open(request, timeout=self.timeout) as response:
                raw = response.read()
                return json.loads(raw) if raw else None
        except HTTPError as error:
            with error:
                raw = error.read().decode(errors="replace")
            try:
                data = json.loads(raw)
            except ValueError:
                data = raw
            raise ApiError(error.code, data) from error
