"""CSV loader (gifting events, payment gateway logs). One Document per row."""
from __future__ import annotations

import csv
from pathlib import Path

from app.extractors.base import doc


def load_csvs(logs_dir) -> list:
    docs = []
    for csv_path in sorted(Path(logs_dir).glob("*.csv")):
        with open(csv_path, newline="", encoding="utf-8", errors="replace") as f:
            reader = csv.DictReader(f)
            for i, row in enumerate(reader, start=2):  # header is line 1
                text = "; ".join(f"{k}={v}" for k, v in row.items() if v is not None)
                docs.append(
                    doc(
                        text=text,
                        source_type="csv",
                        source_file=csv_path.name,
                        line_number=i,
                        row_index=i - 1,
                    )
                )
    return docs
