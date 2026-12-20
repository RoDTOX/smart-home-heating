#!/usr/bin/env python3
"""RFC 6238 TOTP (Google Authenticator / Bitwarden / Authy) + single-use recovery codes.
Pure Python stdlib; uses local `qrencode` binary for offline SVG QR generation (never leaks secrets externally).
"""

import base64
import hashlib
import hmac
import secrets
import shutil
import struct
import subprocess
import time
from urllib.parse import quote


def generate_secret(num_bytes: int = 20) -> str:
    return base64.b32encode(secrets.token_bytes(num_bytes)).decode("ascii").rstrip("=")


def _b32_decode(secret: str) -> bytes:
    cleaned = "".join(ch for ch in (secret or "").strip().upper() if ch.isalnum())
    pad = "=" * (-len(cleaned) % 8)
    return base64.b32decode(cleaned + pad, casefold=True)


def totp_code(secret: str, for_time: int | None = None, step: int = 30, digits: int = 6) -> str:
    key = _b32_decode(secret)
    t = int(time.time() if for_time is None else for_time)
    counter = t // step
    msg = struct.pack(">Q", counter)
    digest = hmac.new(key, msg, hashlib.sha1).digest()
    offset = digest[-1] & 0x0F
    code_int = struct.unpack(">I", digest[offset : offset + 4])[0] & 0x7FFFFFFF
    return str(code_int % (10 ** digits)).zfill(digits)


def verify_totp(secret: str, code: str, window: int = 1, step: int = 30, for_time: int | None = None) -> bool:
    if not secret:
        return False
    norm = "".join(ch for ch in (code or "").strip() if ch.isdigit())
    if len(norm) != 6:
        return False
    t = int(time.time() if for_time is None else for_time)
    matched = False
    for delta in range(-window, window + 1):
        cand = totp_code(secret, for_time=t + delta * step, step=step)
        if hmac.compare_digest(norm, cand):
            matched = True
    return matched


def otpauth_uri(secret: str, account: str, issuer: str = "MySmartHome") -> str:
    label = f"{quote(issuer)}:{quote(account)}"
    return f"otpauth://totp/{label}?secret={secret}&issuer={quote(issuer)}&algorithm=SHA1&digits=6&period=30"


def _norm_recovery(code: str) -> str:
    return "".join(ch for ch in (code or "").strip().upper() if ch.isalnum())


def hash_recovery_code(code: str) -> str:
    return hashlib.sha256(_norm_recovery(code).encode("utf-8")).hexdigest()


def generate_recovery_codes(count: int = 8) -> tuple[list[str], list[str]]:
    plain: list[str] = []
    hashes: list[str] = []
    alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
    for _ in range(count):
        raw = "".join(secrets.choice(alphabet) for _ in range(8))
        code = f"{raw[:4]}-{raw[4:]}"
        plain.append(code)
        hashes.append(hash_recovery_code(code))
    return plain, hashes


def consume_recovery_code(code: str, hashes: list[str]) -> tuple[bool, list[str]]:
    norm = _norm_recovery(code)
    if len(norm) < 6 or not hashes:
        return False, list(hashes)
    target = hashlib.sha256(norm.encode("utf-8")).hexdigest()
    remaining: list[str] = []
    found = False
    for h in hashes:
        if not found and hmac.compare_digest(h, target):
            found = True
            continue
        remaining.append(h)
    return found, remaining


def qr_svg(uri: str) -> str:
    if not uri or not shutil.which("qrencode"):
        return ""
    try:
        res = subprocess.run(
            ["qrencode", "-t", "SVG", "-m", "2", "--rle", "-o", "-", uri],
            capture_output=True,
            text=True,
            timeout=5,
            check=False,
        )
        if res.returncode == 0 and "<svg" in res.stdout:
            return res.stdout
    except Exception:
        pass
    return ""
