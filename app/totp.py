"""Minimal RFC 6238 TOTP (no external dependency)."""
import base64
import hashlib
import hmac
import secrets
import struct
import time
from urllib.parse import quote


def new_secret() -> str:
    return base64.b32encode(secrets.token_bytes(20)).decode().rstrip("=")


def _key(secret: str) -> bytes:
    s = secret.strip().replace(" ", "").upper()
    s += "=" * (-len(s) % 8)
    return base64.b32decode(s)


def code_at(secret: str, counter: int, digits: int = 6) -> str:
    digest = hmac.new(_key(secret), struct.pack(">Q", counter), hashlib.sha1).digest()
    off = digest[-1] & 0x0F
    num = struct.unpack(">I", digest[off:off + 4])[0] & 0x7FFFFFFF
    return str(num % (10 ** digits)).zfill(digits)


def verify(secret: str, code: str, last_counter: int = -1, window: int = 1, step: int = 30):
    """Return the matched counter (int) or None. Rejects reuse of last_counter or older."""
    code = (code or "").strip().replace(" ", "")
    if not code.isdigit() or len(code) != 6:
        return None
    now = int(time.time() // step)
    for c in range(now - window, now + window + 1):
        if c <= last_counter:
            continue
        if hmac.compare_digest(code_at(secret, c), code):
            return c
    return None


def uri(secret: str, account: str = "owner", issuer: str = "Accounts") -> str:
    return (f"otpauth://totp/{quote(issuer)}:{quote(account)}?secret={secret}"
            f"&issuer={quote(issuer)}&algorithm=SHA1&digits=6&period=30")


def qr_svg(data: str):
    """SVG QR code if the optional 'qrcode' package is installed, else None."""
    try:
        import qrcode
        import qrcode.image.svg
        img = qrcode.make(data, image_factory=qrcode.image.svg.SvgPathImage, box_size=8, border=2)
        out = img.to_string()
        return out.decode() if isinstance(out, bytes) else out
    except Exception:
        return None
