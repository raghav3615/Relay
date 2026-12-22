from base64 import b64encode
from collections.abc import Callable
from typing import TypedDict


class Login(TypedDict):
    username: str
    password: str


Secret = str | Callable[[], str]
Credentials = TypedDict("Credentials", {FIELDS}, total=False)
_SCHEMES: dict[str, dict[str, str]] = {SCHEMES}


def authorize(options: list[list[str]], credentials: Credentials,
              headers: dict[str, str], query: list[tuple[str, str]]) -> None:
    values = dict(credentials)
    for group in options:
        if all(values.get(key) for key in group):
            break
    else:
        raise ValueError(f"Missing credentials for {options}")
    for key in group:
        scheme = _SCHEMES[key]
        name = scheme["name"]
        secret = values[key]
        if scheme["kind"] == "basic":
            if not isinstance(secret, dict) or not secret.get("username") or not secret.get("password"):
                raise ValueError("Missing Basic credentials")
            data = (secret["username"] + ":" + secret["password"]).encode()
            value = "Basic " + b64encode(data).decode()
        else:
            value = secret() if callable(secret) else secret
            if not isinstance(value, str) or not value:
                raise ValueError("Missing API key or access token")
            if scheme["kind"] == "bearer":
                value = "Bearer " + value
        if scheme["location"] == "query":
            query[:] = [(k, v) for k, v in query if k != name]
            query.append((name, value))
        else:
            headers[name] = value
