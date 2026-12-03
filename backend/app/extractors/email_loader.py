"""Email loader (emails.json plus text attachments)."""
from __future__ import annotations

import json
from pathlib import Path

from app.extractors.base import doc


def load_emails(emails_dir) -> list:
    docs = []
    emails_path = emails_dir / "emails.json"
    with open(emails_path, encoding="utf-8", errors="replace") as f:
        emails = json.load(f)

    for email in emails:
        eid = email.get("email_id", "?")
        text = (
            f"Subject: {email.get('subject', '')}\n"
            f"From: {email.get('sender', '')}\n"
            f"To: {', '.join(email.get('recipients', []))}\n"
            f"CC: {', '.join(email.get('cc', []))}\n"
            f"Date: {email.get('timestamp_utc', '')}\n\n"
            f"{email.get('body', '')}"
        )
        docs.append(
            doc(
                text=text,
                source_type="email",
                source_file="emails.json",
                email_id=eid,
                thread_id=email.get("thread_id"),
                sender=email.get("sender"),
                recipients=email.get("recipients"),
                timestamp_utc=email.get("timestamp_utc"),
            )
        )

    # Email attachments (plain text files)
    att_dir = emails_dir / "attachments"
    if att_dir.exists():
        for att in sorted(att_dir.iterdir()):
            if att.is_file():
                text = att.read_text(encoding="utf-8", errors="replace")
                docs.append(
                    doc(
                        text=text,
                        source_type="email_attachment",
                        source_file=att.name,
                        email_id="ATTACHMENT",
                    )
                )
    return docs
