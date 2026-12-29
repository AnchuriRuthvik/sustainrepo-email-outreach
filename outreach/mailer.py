"""Build and send one email through GoDaddy SMTP, then file a copy in the Sent folder."""

from __future__ import annotations

import html
import imaplib
import re
import smtplib
import time
from email.message import EmailMessage
from email.utils import formatdate, make_msgid

SIGNATURE = (
    "Thanks & Regards,\n"
    "Ruthvik Anchuri\n"
    "Director | SustainRepo\n"
    "www.sustainrepo.com\n"
    "+91 9642992190"
)
OPT_OUT = "PS: If you'd rather not hear from me again, just reply \"opt out\" and I won't email you again."
FONT = "font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:14px;line-height:1.6;color:#1f2933"


BULLET_RE = re.compile(r"^[ \t]*[*\-\u2022\u2013][ \t]+(.+?)[ \t]*$")


def split_bullets(text: str) -> list[tuple[str, list[str] | str]]:
    """Split text into ("text", str) and ("list", [items]) blocks.

    A bullet is a line starting with "* ", "- ", "\u2022 " or "\u2013 ". Draft cells use stars; the email shows real bullets.
    """
    blocks: list[tuple[str, list[str] | str]] = []
    para: list[str] = []
    items: list[str] = []

    def flush_para() -> None:
        if para:
            blocks.append(("text", "\n".join(para)))
            para.clear()

    def flush_items() -> None:
        if items:
            blocks.append(("list", list(items)))
            items.clear()

    for line in text.split("\n"):
        m = BULLET_RE.match(line)
        if m:
            flush_para()
            items.append(m.group(1))
        else:
            flush_items()
            para.append(line)
    flush_items()
    flush_para()
    return blocks


def plain_with_bullets(text: str) -> str:
    out = []
    for kind, val in split_bullets(text):
        out.append("\n".join(f"\u2022 {i}" for i in val) if kind == "list" else val)
    return "\n".join(out)


def build_message(*, sender_email: str, sender_name: str, to_email: str, subject: str, body: str,
                  in_reply_to: str | None = None, quote: tuple[str, str] | None = None) -> EmailMessage:
    """quote = (when, original body): a follow-up shows the earlier email underneath, like a normal reply."""
    body = body.strip()
    # Drop a sign-off if a draft already carries one, so the signature never doubles.
    body = re.sub(r"\n\s*(thanks\s*(&|and)\s*regards|best\s+regards|regards),?\s*\n.*$", "", body,
                  flags=re.I | re.S).strip()
    plain = f"{plain_with_bullets(body)}\n\n{SIGNATURE}\n\n{OPT_OUT}"
    if quote:
        q_when, q_body = quote
        q_plain = plain_with_bullets(q_body.strip())
        plain += f"\n\nOn {q_when}, {sender_name} <{sender_email}> wrote:\n" + "\n".join("> " + l for l in q_plain.split("\n"))

    def to_html(text: str) -> str:
        return html.escape(text).replace("\n", "<br>\n")

    def body_html(text: str) -> str:
        parts = []
        for kind, val in split_bullets(text):
            if kind == "list":
                lis = "".join(f"<li style=\"margin:0 0 4px 0\">{html.escape(i)}</li>" for i in val)
                parts.append(f"<ul style=\"margin:8px 0;padding-left:22px\">{lis}</ul>")
            else:
                parts.append(to_html(val.strip("\n")) if val.strip("\n") else "")
        # Paragraph text keeps its own <br> line breaks; lists sit between them without extra blank lines.
        return "".join(p if p.startswith("<ul") else (p + "<br>\n" if p else "") for p in parts)

    site_link = '<a href="https://www.sustainrepo.com">www.sustainrepo.com</a>'
    sig_html = to_html(SIGNATURE).replace("www.sustainrepo.com", site_link)
    html_body = (
        "<!DOCTYPE html><html><head><meta charset=\"utf-8\"></head>"
        f"<body style=\"{FONT}\">"
        f"<div>{body_html(body)}</div>"
        f"<div style=\"margin-top:20px\">{sig_html}</div>"
        f"<div style=\"margin-top:24px;font-size:12px;color:#6b7280\">{to_html(OPT_OUT)}</div>"
        + (f"<div style=\"margin-top:20px;color:#6b7280\">On {html.escape(quote[0])}, {html.escape(sender_name)} "
           f"&lt;{html.escape(sender_email)}&gt; wrote:</div>"
           f"<blockquote style=\"margin:6px 0 0 0;padding-left:12px;border-left:3px solid #d1d5db;color:#4b5563\">"
           f"{body_html(quote[1].strip())}</blockquote>" if quote else "")
        + "</body></html>"
    )

    msg = EmailMessage()
    msg["From"] = f"{sender_name} <{sender_email}>"
    msg["To"] = to_email
    msg["Subject"] = subject.strip()
    msg["Date"] = formatdate(localtime=True)
    msg["Message-ID"] = make_msgid(domain=sender_email.split("@")[-1])
    msg["List-Unsubscribe"] = f"<mailto:{sender_email}?subject=unsubscribe>"
    if in_reply_to:
        msg["In-Reply-To"] = in_reply_to
        msg["References"] = in_reply_to
    msg.set_content(plain)
    msg.add_alternative(html_body, subtype="html")
    return msg


def send(msg: EmailMessage, *, host: str, port: int, user: str, password: str) -> None:
    with smtplib.SMTP(host, port, timeout=30) as s:
        s.ehlo()
        s.starttls()
        s.ehlo()
        s.login(user, password)
        s.send_message(msg)


def find_sent_folder(imap: imaplib.IMAP4_SSL) -> str:
    status, folders = imap.list()
    if status == "OK":
        for raw in folders or []:
            line = raw.decode(errors="ignore") if isinstance(raw, bytes) else str(raw)
            if "\\sent" in line.lower():
                m = re.search(r'"([^"]+)"\s*$', line) or re.search(r"(\S+)\s*$", line)
                if m:
                    return m.group(1)
    return "Sent"


def file_in_sent(msg: EmailMessage, *, host: str, user: str, password: str) -> None:
    """Best effort: GoDaddy SMTP does not keep a copy, so append one to the Sent folder."""
    try:
        with imaplib.IMAP4_SSL(host, 993, timeout=20) as imap:
            imap.login(user, password)
            folder = find_sent_folder(imap)
            imap.append(f'"{folder}"', "\\Seen", imaplib.Time2Internaldate(time.time()), msg.as_bytes())
            imap.logout()
    except Exception as e:  # noqa: BLE001 - never fail a send over the copy
        print(f"note: could not file a copy in Sent: {e}")


def original_text(msg) -> str:
    """The body as it was written: our signature, the opt-out line and any quoted text removed."""
    part = msg.get_body(("plain",))
    text = part.get_content() if part else ""
    text = re.split(r"\n\s*Thanks (?:&|and) Regards", text.replace("\r\n", "\n"), maxsplit=1)[0]
    return text.strip()


def pick_original(messages: list, first_sent) -> dict | None:
    """Among emails to one person, the first email itself: not a reply, sent closest to first_sent (IST)."""
    from datetime import timedelta, timezone
    from email.utils import parsedate_to_datetime
    ist = timezone(timedelta(hours=5, minutes=30))
    best = None
    for m in messages:
        subject = re.sub(r"\s+", " ", str(m.get("Subject", ""))).strip()
        if not subject or re.match(r"re:", subject, re.I) or not m.get("Message-ID"):
            continue
        try:
            when = parsedate_to_datetime(str(m["Date"]))
            when = when.astimezone(ist).replace(tzinfo=None) if when.tzinfo else when
        except (TypeError, ValueError):
            continue
        gap = abs((when - first_sent).total_seconds())
        if gap <= 86400 and (best is None or gap < best[0]):
            best = (gap, {"message_id": str(m["Message-ID"]).strip(), "subject": subject, "body": original_text(m)})
    return best[1] if best else None


def find_original(*, host: str, user: str, password: str, to_email: str, first_sent) -> dict | None:
    """The email this person really received, read from the Sent folder. Raises if the mailbox cannot be read."""
    from email import message_from_bytes, policy
    with imaplib.IMAP4_SSL(host, 993, timeout=20) as imap:
        imap.login(user, password)
        imap.select(f'"{find_sent_folder(imap)}"', readonly=True)
        status, data = imap.search(None, "TO", f'"{to_email}"')
        if status != "OK":
            raise RuntimeError("Sent folder search failed")
        found = []
        for num in (data[0].split() if data and data[0] else [])[-20:]:
            st, parts = imap.fetch(num, "(BODY.PEEK[])")
            if st == "OK" and parts and isinstance(parts[0], tuple):
                found.append(message_from_bytes(parts[0][1], policy=policy.default))
        imap.logout()
    return pick_original(found, first_sent)
