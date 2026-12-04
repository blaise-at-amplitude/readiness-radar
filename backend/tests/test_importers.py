from datetime import datetime

import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.db import Base, make_engine, make_session_factory
from app.importers import ImportFormatError, run_import
from app.models import Assignment, Person, Training


@pytest.fixture
def session(tmp_path):
    engine = make_engine(f"sqlite:///{tmp_path / 'test.db'}")
    Base.metadata.create_all(engine)
    with make_session_factory(engine)() as db:
        yield db


HRIS = b"""email,name,title,team,manager_email
ada@example.com,Ada Lovelace,Director,Growth,
bo@example.com,Bo Chen,Analyst,Growth,ada@example.com
"""


def _assignment(session: Session, email: str, external_id: str) -> Assignment:
    return session.scalar(
        select(Assignment)
        .join(Assignment.person)
        .join(Assignment.training)
        .where(Person.email == email, Training.external_id == external_id)
    )


def test_hris_links_direct_reports(session):
    report = run_import(session, "hris", HRIS)

    assert report.imported == 2
    assert report.skipped == 0
    bo = session.scalar(select(Person).where(Person.email == "bo@example.com"))
    assert bo.manager_email == "ada@example.com"


def test_bad_assignment_rows_are_skipped_and_reported(session):
    run_import(session, "hris", HRIS)
    csv_bytes = b"""source,external_id,title,email,assigned_at,due_at,completed_at
yoodli,pm-101,PM basics,bo@example.com,2026-01-05,2026-02-01,2026-01-20
spekit,onboard-1,Onboarding,nobody@example.com,2026-01-05,,
slack,x,X,bo@example.com,2026-01-05,,
spekit,onboard-1,Onboarding,bo@example.com,2026-01-10,,2026-01-01
"""
    report = run_import(session, "assignments", csv_bytes)

    assert report.rows == 4
    assert report.imported == 1
    assert report.skipped == 3
    assert [error.line for error in report.errors] == [3, 4, 5]
    assert _assignment(session, "bo@example.com", "pm-101").completed_at == datetime(2026, 1, 20)


def test_zoom_attendance_counts_as_completion(session):
    run_import(session, "hris", HRIS)
    csv_bytes = b"""meeting_id,meeting_title,email,assigned_at,attended_at
m-1,Pricing deep dive,bo@example.com,2026-02-01,2026-02-03T17:05:00Z
m-1,Pricing deep dive,ada@example.com,2026-02-01,
"""
    report = run_import(session, "zoom", csv_bytes)

    assert report.imported == 2
    assert _assignment(session, "bo@example.com", "m-1").completed_at == datetime(2026, 2, 3, 17, 5)
    assert _assignment(session, "ada@example.com", "m-1").completed_at is None


def test_reimport_never_clears_a_completion(session):
    run_import(session, "hris", HRIS)
    completed = b"""source,external_id,email,assigned_at,completed_at
yoodli,pm-101,bo@example.com,2026-01-05,2026-01-20
"""
    not_completed = b"""source,external_id,email,assigned_at,completed_at
yoodli,pm-101,bo@example.com,2026-01-05,
"""
    run_import(session, "assignments", completed)
    run_import(session, "assignments", not_completed)

    assert _assignment(session, "bo@example.com", "pm-101").completed_at == datetime(2026, 1, 20)


def test_missing_required_columns_is_a_format_error(session):
    with pytest.raises(ImportFormatError, match="meeting_id"):
        run_import(session, "zoom", b"email\nx@example.com\n")


def test_non_utf8_file_is_rejected(session):
    with pytest.raises(ImportFormatError, match="UTF-8"):
        run_import(session, "hris", "email,name\né@example.com,Zoë\n".encode("latin-1"))
