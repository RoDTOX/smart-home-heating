#!/usr/bin/env python3
"""Optional SMTP email sender for SmartHeating Hub with safe Docker-log fallback."""

import html
import os
import smtplib
from email.message import EmailMessage


def is_smtp_configured() -> bool:
    return bool(os.environ.get("SMTP_HOST", "").strip())


def _send_email(
    to_email: str,
    subject: str,
    text_body: str,
    html_body: str | None,
    fallback_log: str,
) -> dict:
    host = os.environ.get("SMTP_HOST", "").strip()
    port_raw = os.environ.get("SMTP_PORT", "587").strip()
    user = os.environ.get("SMTP_USER", "").strip()
    password = os.environ.get("SMTP_PASS", "").strip()
    from_addr = os.environ.get("SMTP_FROM", "").strip() or "SmartHeating <noreply@mysmarthome.cc>"

    if not host:
        print(f"[sh-hub][mailer][FALLBACK] {fallback_log}")
        return {"sent": False, "fallback": True}

    try:
        port = int(port_raw) if port_raw else 587
    except ValueError:
        port = 587

    msg = EmailMessage()
    msg["Subject"] = subject
    msg["From"] = from_addr
    msg["To"] = to_email
    msg.set_content(text_body)
    if html_body:
        msg.add_alternative(html_body, subtype="html")

    try:
        if port == 465:
            with smtplib.SMTP_SSL(host, port, timeout=12) as srv:
                if user and password:
                    srv.login(user, password)
                srv.send_message(msg)
        else:
            with smtplib.SMTP(host, port, timeout=12) as srv:
                srv.ehlo()
                try:
                    srv.starttls()
                    srv.ehlo()
                except smtplib.SMTPNotSupportedError:
                    pass
                if user and password:
                    srv.login(user, password)
                srv.send_message(msg)
        print(f"[sh-hub][mailer] sent '{subject}' to {to_email}")
        return {"sent": True, "fallback": False}
    except Exception as exc:
        print(f"[sh-hub][mailer][FALLBACK] SMTP failed ({exc}); {fallback_log}")
        return {"sent": False, "fallback": True}


def send_reset_email(to_email: str, code: str, base_url: str = "") -> dict:
    link_hint = f"\nLink hub: {base_url.rstrip('/')}/" if base_url else ""
    text = (
        f"Salut,\n\n"
        f"Codul tau de resetare a parolei SmartHeating este: {code}\n"
        f"Codul expira in 15 minute.{link_hint}\n\n"
        f"Daca nu ai cerut aceasta resetare, ignora acest mesaj.\n"
    )
    return _send_email(
        to_email,
        f"SmartHeating - Cod resetare parola: {code}",
        text,
        None,
        f"reset code for {to_email}: {code}",
    )


def send_verification_email(to_email: str, name: str, token: str, base_url: str) -> dict:
    root = base_url.rstrip("/") or "https://heating.mysmarthome.cc"
    verify_url = f"{root}/?verify={token}"
    guide_url = f"{root}/guide"
    safe_name = html.escape(name or "Utilizator")
    safe_verify = html.escape(verify_url)
    safe_guide = html.escape(guide_url)

    text = (
        f"Salut {name or 'Utilizator'},\n\n"
        f"Bine ai venit in SmartHeating Cloud! Confirma adresa de email accesand link-ul de mai jos (valabil 24h). "
        f"Emailul este folosit pentru recuperarea parolei si notificari; placa ta functioneaza si fara confirmare:\n"
        f"{verify_url}\n\n"
        f"Ghid rapid de instalare: {guide_url}\n\n"
        f"Daca nu ai creat acest cont, ignora acest mesaj.\n"
    )
    html_body = (
        f"<div style='font-family:Arial,sans-serif;max-width:560px;margin:0 auto;padding:20px;color:#111827'>"
        f"<h2 style='margin:0 0 12px;color:#2563eb'>SmartHeating Cloud</h2>"
        f"<p>Salut <strong>{safe_name}</strong>,</p>"
        f"<p>Confirma adresa de email (link valabil 24h). Este folosita pentru recuperarea parolei si notificari; "
        f"controllerul tau SmartHeating functioneaza si fara confirmare.</p>"
        f"<p style='margin:20px 0'><a href='{safe_verify}' "
        f"style='background:#2563eb;color:#ffffff;padding:12px 20px;border-radius:10px;text-decoration:none;font-weight:700;display:inline-block'>"
        f"Confirma emailul</a></p>"
        f"<p style='font-size:12px;color:#4b5563'>Sau copiaza link-ul: <br><code>{safe_verify}</code></p>"
        f"<hr style='border:none;border-top:1px solid #e5e7eb;margin:20px 0'>"
        f"<p style='font-size:13px;color:#4b5563'>Ai nevoie de ajutor la instalare? <a href='{safe_guide}'>Deschide Ghidul SmartHeating</a></p>"
        f"</div>"
    )
    return _send_email(
        to_email,
        "SmartHeating - Confirma adresa de email",
        text,
        html_body,
        f"verify link for {to_email}: {verify_url}",
    )


def send_activation_email(
    to_email: str,
    name: str,
    device_name: str,
    serial: str,
    lan_ip: str,
    base_url: str,
) -> dict:
    root = base_url.rstrip("/") or "https://heating.mysmarthome.cc"
    guide_url = f"{root}/guide"
    safe_name = html.escape(name or "Utilizator")
    safe_dev = html.escape(device_name or "SmartHeating")
    safe_ser = html.escape(serial or "SH-NEW")
    safe_ip = html.escape(lan_ip or "in curs de detectare")
    safe_guide = html.escape(guide_url)

    text = (
        f"Salut {name or 'Utilizator'},\n\n"
        f"Dispozitivul '{device_name}' a fost activat pe contul tau SmartHeating Cloud.\n"
        f"- Serial hardware: {serial or '-'}\n"
        f"- Acces Cloud: {root}/\n"
        f"- Acces local Zero-IP (in aceeasi retea Wi-Fi): http://smartheating.local\n"
        f"- IP LAN raportat: {lan_ip or '-'}\n"
        f"- Manual & Ghid client: {guide_url}\n"
    )
    html_body = (
        f"<div style='font-family:Arial,sans-serif;max-width:560px;margin:0 auto;padding:20px;color:#111827'>"
        f"<h2 style='margin:0 0 12px;color:#15803d'>Dispozitiv SmartHeating activat</h2>"
        f"<p>Salut <strong>{safe_name}</strong>,</p>"
        f"<p>Controllerul <strong>{safe_dev}</strong> a fost asociat contului tau.</p>"
        f"<table style='width:100%;border-collapse:collapse;background:#f4f6fa;border-radius:10px'>"
        f"<tr><td style='padding:8px 12px;font-size:13px;color:#4b5563'>Serial hardware</td><td style='padding:8px 12px;font-weight:700'><code>{safe_ser}</code></td></tr>"
        f"<tr><td style='padding:8px 12px;font-size:13px;color:#4b5563'>Acces local (fara IP)</td><td style='padding:8px 12px;font-weight:700'><code>http://smartheating.local</code></td></tr>"
        f"<tr><td style='padding:8px 12px;font-size:13px;color:#4b5563'>IP LAN</td><td style='padding:8px 12px'><code>{safe_ip}</code></td></tr>"
        f"</table>"
        f"<p style='margin:18px 0'><a href='{html.escape(root)}/' "
        f"style='background:#2563eb;color:#ffffff;padding:10px 18px;border-radius:10px;text-decoration:none;font-weight:700;display:inline-block'>"
        f"Deschide Panoul Cloud</a> "
        f"<a href='{safe_guide}' style='margin-left:10px;color:#2563eb;font-weight:600;text-decoration:none'>Manual Client</a></p>"
        f"</div>"
    )
    return _send_email(
        to_email,
        f"SmartHeating - Dispozitiv activat ({serial or device_name})",
        text,
        html_body,
        f"device activated for {to_email}: {device_name} serial={serial} ip={lan_ip}",
    )


def send_test_email(to_email: str, base_url: str = "") -> dict:
    root = base_url.rstrip("/") or "https://heating.mysmarthome.cc"
    text = (
        f"Acesta este un email de test trimis din panoul MySmartHome Server Admin ({root}/admin).\n"
        f"Configuratia SMTP functioneaza corect.\n"
    )
    return _send_email(
        to_email,
        "MySmartHome - Test configurare SMTP",
        text,
        None,
        f"SMTP test email requested for {to_email}",
    )
