#!/usr/bin/env python3
"""Application-layer crypto helpers for SmartHeating Cloud Hub (V1 zero-TLS)."""

import hashlib
import json
import os
from pathlib import Path

from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec, utils
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

PUB_KEY_LEN = 65
GCM_NONCE_LEN = 12
GCM_TAG_LEN = 16
GCM_OVERHEAD = GCM_NONCE_LEN + GCM_TAG_LEN


def load_or_create_hub_key(data_dir: Path):
    """Load persistent P-256 hub private key from data_dir/hub_key.pem, or create one."""
    data_dir = Path(data_dir)
    data_dir.mkdir(parents=True, exist_ok=True)
    key_path = data_dir / "hub_key.pem"
    if key_path.is_file():
        priv = serialization.load_pem_private_key(key_path.read_bytes(), password=None)
    else:
        priv = ec.generate_private_key(ec.SECP256R1())
        pem = priv.private_bytes(
            encoding=serialization.Encoding.PEM,
            format=serialization.PrivateFormat.PKCS8,
            encryption_algorithm=serialization.NoEncryption(),
        )
        key_path.write_bytes(pem)
        try:
            os.chmod(key_path, 0o600)
        except OSError:
            pass
    pub_bytes = priv.public_key().public_bytes(
        serialization.Encoding.X962,
        serialization.PublicFormat.UncompressedPoint,
    )
    return priv, pub_bytes


def derive_hb_key_hex(device_token: str) -> str:
    return hashlib.sha256(b"sh-hb-v1:" + device_token.encode("utf-8")).hexdigest()


def decrypt_pair_request(hub_priv, path: str, raw: bytes) -> tuple[dict, bytes]:
    if len(raw) < PUB_KEY_LEN + GCM_OVERHEAD:
        raise ValueError("cipher_too_short")
    dev_pub = ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP256R1(), raw[:PUB_KEY_LEN])
    shared = hub_priv.exchange(ec.ECDH(), dev_pub)
    req_key = hashlib.sha256(b"sh-pair-req-v1:" + shared).digest()
    resp_key = hashlib.sha256(b"sh-pair-resp-v1:" + shared).digest()
    nonce = raw[PUB_KEY_LEN : PUB_KEY_LEN + GCM_NONCE_LEN]
    ct_tag = raw[PUB_KEY_LEN + GCM_NONCE_LEN :]
    plain = AESGCM(req_key).decrypt(nonce, ct_tag, path.encode("utf-8"))
    obj = json.loads(plain.decode("utf-8"))
    if not isinstance(obj, dict):
        raise ValueError("json_must_be_object")
    return obj, resp_key


def encrypt_pair_response(resp_key: bytes, path: str, obj: dict) -> bytes:
    nonce = os.urandom(GCM_NONCE_LEN)
    plain = json.dumps(obj, separators=(",", ":")).encode("utf-8")
    ct_tag = AESGCM(resp_key).encrypt(nonce, plain, path.encode("utf-8"))
    return nonce + ct_tag


def decrypt_heartbeat(hb_key_hex: str, device_id: str, seq: int, raw: bytes) -> dict:
    if len(raw) < GCM_OVERHEAD:
        raise ValueError("cipher_too_short")
    key = bytes.fromhex(hb_key_hex)
    nonce = raw[:GCM_NONCE_LEN]
    ct_tag = raw[GCM_NONCE_LEN:]
    aad = f"hb:{device_id}:{seq}".encode("utf-8")
    plain = AESGCM(key).decrypt(nonce, ct_tag, aad)
    obj = json.loads(plain.decode("utf-8"))
    if not isinstance(obj, dict):
        raise ValueError("json_must_be_object")
    return obj


def encrypt_heartbeat_response(hb_key_hex: str, device_id: str, seq: int, obj: dict) -> bytes:
    key = bytes.fromhex(hb_key_hex)
    nonce = os.urandom(GCM_NONCE_LEN)
    plain = json.dumps(obj, separators=(",", ":")).encode("utf-8")
    aad = f"hb-resp:{device_id}:{seq}".encode("utf-8")
    return nonce + AESGCM(key).encrypt(nonce, plain, aad)


def decrypt_heartbeat_response(hb_key_hex: str, device_id: str, seq: int, raw: bytes) -> dict:
    if len(raw) < GCM_OVERHEAD:
        raise ValueError("cipher_too_short")
    key = bytes.fromhex(hb_key_hex)
    nonce = raw[:GCM_NONCE_LEN]
    ct_tag = raw[GCM_NONCE_LEN:]
    aad = f"hb-resp:{device_id}:{seq}".encode("utf-8")
    plain = AESGCM(key).decrypt(nonce, ct_tag, aad)
    obj = json.loads(plain.decode("utf-8"))
    if not isinstance(obj, dict):
        raise ValueError("json_must_be_object")
    return obj


def encrypt_cmd_ack(hb_key_hex: str, device_id: str, seq: int, obj: dict) -> bytes:
    key = bytes.fromhex(hb_key_hex)
    nonce = os.urandom(GCM_NONCE_LEN)
    plain = json.dumps(obj, separators=(",", ":")).encode("utf-8")
    aad = f"ack:{device_id}:{seq}".encode("utf-8")
    return nonce + AESGCM(key).encrypt(nonce, plain, aad)


def decrypt_cmd_ack(hb_key_hex: str, device_id: str, seq: int, raw: bytes) -> dict:
    if len(raw) < GCM_OVERHEAD:
        raise ValueError("cipher_too_short")
    key = bytes.fromhex(hb_key_hex)
    nonce = raw[:GCM_NONCE_LEN]
    ct_tag = raw[GCM_NONCE_LEN:]
    aad = f"ack:{device_id}:{seq}".encode("utf-8")
    plain = AESGCM(key).decrypt(nonce, ct_tag, aad)
    obj = json.loads(plain.decode("utf-8"))
    if not isinstance(obj, dict):
        raise ValueError("json_must_be_object")
    return obj


def canonical_ota_message(manifest: dict) -> bytes:
    return (
        f"sh-ota-v1\n"
        f"{manifest['version']}\n"
        f"{manifest['fwUrl']}\n"
        f"{manifest['fwSha256']}\n"
        f"{int(manifest['fwSize'])}\n"
        f"{manifest.get('uiUrl', '')}\n"
        f"{manifest.get('uiSha256', '')}\n"
        f"{int(manifest.get('uiSize', 0))}"
    ).encode("utf-8")


def canonical_ota_critical_message(manifest: dict) -> bytes:
    return (
        f"sh-ota-crit-v1\n"
        f"{manifest['version']}\n"
        f"{manifest['fwSha256']}\n"
        f"1"
    ).encode("utf-8")


def _sign_bytes_p256(priv_pem_path: Path, msg: bytes) -> str:
    priv = serialization.load_pem_private_key(Path(priv_pem_path).read_bytes(), password=None)
    der_sig = priv.sign(msg, ec.ECDSA(hashes.SHA256()))
    r, s = utils.decode_dss_signature(der_sig)
    return (r.to_bytes(32, "big") + s.to_bytes(32, "big")).hex()


def _verify_bytes_p256(pub_bytes_65: bytes, msg: bytes, sig_hex: str) -> bool:
    if not sig_hex or len(sig_hex) != 128:
        return False
    try:
        sig_raw = bytes.fromhex(sig_hex)
        r = int.from_bytes(sig_raw[:32], "big")
        s = int.from_bytes(sig_raw[32:], "big")
        der_sig = utils.encode_dss_signature(r, s)
        pub = ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP256R1(), pub_bytes_65)
        pub.verify(der_sig, msg, ec.ECDSA(hashes.SHA256()))
        return True
    except Exception:
        return False


def sign_ota_manifest(priv_pem_path: Path, manifest: dict) -> str:
    return _sign_bytes_p256(priv_pem_path, canonical_ota_message(manifest))


def verify_ota_manifest(pub_bytes_65: bytes, manifest: dict, sig_hex: str) -> bool:
    return _verify_bytes_p256(pub_bytes_65, canonical_ota_message(manifest), sig_hex)


def sign_ota_critical(priv_pem_path: Path, manifest: dict) -> str:
    return _sign_bytes_p256(priv_pem_path, canonical_ota_critical_message(manifest))


def verify_ota_critical(pub_bytes_65: bytes, manifest: dict, critical_sig_hex: str) -> bool:
    return _verify_bytes_p256(pub_bytes_65, canonical_ota_critical_message(manifest), critical_sig_hex)
