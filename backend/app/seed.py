from __future__ import annotations

from pathlib import Path

from .config import get_settings
from .db import Base, make_engine, make_session_factory
from .importers import ImportReport, run_import

SAMPLE_DIR = Path(__file__).resolve().parents[2] / "sample_data"
SEED_FILES = (
    ("hris", "hris.csv"),
    ("assignments", "assignments.csv"),
    ("zoom", "zoom_attendance.csv"),
)


def seed(database_url: str | None = None) -> list[ImportReport]:
    engine = make_engine(database_url or get_settings().database_url)
    Base.metadata.create_all(engine)
    reports: list[ImportReport] = []
    with make_session_factory(engine)() as session:
        for kind, filename in SEED_FILES:
            reports.append(run_import(session, kind, (SAMPLE_DIR / filename).read_bytes()))
    return reports


if __name__ == "__main__":
    for report in seed():
        print(f"{report.kind}: imported {report.imported} of {report.rows} rows, skipped {report.skipped}")
