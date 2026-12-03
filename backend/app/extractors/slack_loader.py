"""Slack loader (channels, users, messages)."""
from __future__ import annotations

import json
from pathlib import Path

from app.extractors.base import doc


def load_slack(slack_dir) -> list:
    docs = []

    # Users directory
    users_path = slack_dir / "users.json"
    with open(users_path, encoding="utf-8", errors="replace") as f:
        users = json.load(f)
    for u in users:
        text = (
            f"Slack user {u.get('display_name')} ({u.get('name')}) - "
            f"{u.get('role')} in {u.get('department')} - {u.get('email')}"
        )
        docs.append(
            doc(
                text=text,
                source_type="slack",
                source_file="users.json",
                message_id=u.get("user_id"),
                user_id=u.get("user_id"),
                emp_id=u.get("emp_id"),
                role=u.get("role"),
                department=u.get("department"),
                is_admin=u.get("is_admin"),
            )
        )

    # Channels
    channels_path = slack_dir / "channels.json"
    with open(channels_path, encoding="utf-8", errors="replace") as f:
        channels = json.load(f)
    for c in channels:
        text = (
            f"Channel #{c.get('name')}: {c.get('topic')}. "
            f"Purpose: {c.get('purpose')}. Members: {len(c.get('member_user_ids', []))}"
        )
        docs.append(
            doc(
                text=text,
                source_type="slack",
                source_file="channels.json",
                message_id=c.get("channel_id"),
                channel_id=c.get("channel_id"),
                channel_name=c.get("name"),
                is_private=c.get("is_private"),
            )
        )

    # Messages
    messages_path = slack_dir / "messages.json"
    with open(messages_path, encoding="utf-8", errors="replace") as f:
        messages = json.load(f)
    for m in messages:
        text = (
            f"[{m.get('timestamp_utc')}] {m.get('user_id')} ({m.get('emp_id')}) "
            f"in {m.get('channel_name')}: {m.get('text', '')}"
        )
        docs.append(
            doc(
                text=text,
                source_type="slack",
                source_file="messages.json",
                message_id=m.get("message_id"),
                channel_id=m.get("channel_id"),
                channel_name=m.get("channel_name"),
                user_id=m.get("user_id"),
                emp_id=m.get("emp_id"),
                timestamp_utc=m.get("timestamp_utc"),
            )
        )
    return docs
