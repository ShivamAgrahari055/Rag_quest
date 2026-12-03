"""Log loader (.log text files and JSONL audit logs). One Document per line."""
from __future__ import annotations

import json
from pathlib import Path

from app.extractors.base import doc


def load_logs(logs_dir) -> list:
    docs = []

    # Plain-text log files - one Document per line, preserving line number
    for log_path in sorted(Path(logs_dir).glob("*.log")):
        with open(log_path, encoding="utf-8", errors="replace") as f:
            for i, line in enumerate(f, start=1):
                line = line.rstrip("\n")
                if line.strip():
                    docs.append(
                        doc(
                            text=line,
                            source_type="log",
                            source_file=log_path.name,
                            line_number=i,
                        )
                    )

    # JSONL audit log (one JSON object per line)
    jsonl_path = logs_dir / "cloud_acl_audit.json"
    if jsonl_path.exists():
        with open(jsonl_path, encoding="utf-8", errors="replace") as f:
            for i, line in enumerate(f, start=1):
                line = line.strip()
                if not line:
                    continue
                try:
                    rec = json.loads(line)
                except Exception:
                    continue
                text = "; ".join(f"{k}={v}" for k, v in rec.items())
                docs.append(
                    doc(
                        text=text,
                        source_type="log",
                        source_file=jsonl_path.name,
                        line_number=i,
                    )
                )
    return docs
