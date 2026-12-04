from __future__ import annotations

import csv
import io
from collections.abc import Callable, Iterator
from dataclasses import dataclass, field
from datetime import datetime

from sqlalchemy import select
from sqlalchemy.orm import Session

from .models import Assignment, Person, Training
from .util import normalize_email, parse_timestamp, utcnow

ASSIGNMENT_SOURCES = ("yoodli", "spekit")
MAX_REPORTED_ERRORS = 50
REQUIRED_COLUMNS: dict[str, tuple[str, ...]] = {
    "hris": ("email", "name"),
    "assignments": ("source", "external_id", "email", "assigned_at"),
    "zoom": ("meeting_id", "email"),
}
IMPORT_KINDS = tuple(REQUIRED_COLUMNS)


class ImportFormatError(ValueError):
    """The uploaded file cannot be read as the requested import."""


@dataclass
class RowError:
    line: int
    message: str


@dataclass
class ImportReport:
    kind: str
    rows: int = 0
    imported: int = 0
    skipped: int = 0
    errors: list[RowError] = field(default_factory=list)

    def reject(self, line: int, message: str) -> None:
        self.skipped += 1
        if len(self.errors) < MAX_REPORTED_ERRORS:
            self.errors.append(RowError(line, message))


Row = dict[str, str]


def _read_rows(kind: str, content: bytes) -> csv.DictReader:
    try:
        text = content.decode("utf-8-sig")
    except UnicodeDecodeError as exc:
        raise ImportFormatError("The file must be UTF-8 encoded CSV.") from exc
    reader = csv.DictReader(io.StringIO(text))
    if not reader.fieldnames:
        raise ImportFormatError("The CSV needs a header row.")
    reader.fieldnames = [name.strip().lower() for name in reader.fieldnames]
    missing = [column for column in REQUIRED_COLUMNS[kind] if column not in reader.fieldnames]
    if missing:
        raise ImportFormatError(f"Missing required columns: {', '.join(missing)}.")
    return reader


def _iter_rows(reader: csv.DictReader, report: ImportReport) -> Iterator[tuple[int, Row]]:
    for line, raw in enumerate(reader, start=2):
        report.rows += 1
        yield line, {key: (value or "").strip() for key, value in raw.items() if key is not None}


def _text(row: Row, column: str, required: bool = False) -> str:
    value = row.get(column, "")
    if required and not value:
        raise ValueError(f"{column} is required")
    return value


def _timestamp(row: Row, column: str, required: bool = False) -> datetime | None:
    raw = row.get(column, "")
    if not raw:
        if required:
            raise ValueError(f"{column} is required")
        return None
    try:
        return parse_timestamp(raw)
    except ValueError as exc:
        raise ValueError(f"{column} must be an ISO 8601 date or datetime, got {raw!r}") from exc


def _email(row: Row, column: str) -> str:
    raw = row.get(column, "")
    if not raw:
        raise ValueError(f"{column} is required")
    return normalize_email(raw)


def _optional_email(row: Row, column: str) -> str | None:
    return normalize_email(row[column]) if row.get(column) else None


def _check_completion(assigned_at: datetime, completed_at: datetime | None) -> None:
    if completed_at is not None and completed_at < assigned_at:
        raise ValueError("completed_at cannot be before assigned_at")


def _people_by_email(session: Session) -> dict[str, Person]:
    return {person.email: person for person in session.scalars(select(Person))}


def _known_person(people: dict[str, Person], row: Row) -> Person:
    email = _email(row, "email")
    person = people.get(email)
    if person is None:
        raise ValueError(f"{email} is not in the HRIS directory; import HRIS first")
    return person


def _upsert_training(
    session: Session,
    trainings: dict[tuple[str, str], Training],
    source: str,
    external_id: str,
    title: str,
    kind: str,
) -> Training:
    key = (source, external_id)
    training = trainings.get(key)
    if training is None:
        training = Training(source=source, external_id=external_id, title=title or external_id, kind=kind)
        session.add(training)
        trainings[key] = training
    else:
        if title:
            training.title = title
        if kind:
            training.kind = kind
    return training


def _upsert_assignment(
    session: Session,
    assignments: dict[tuple[str, str, str], Assignment],
    person: Person,
    training: Training,
    assigned_at: datetime,
    due_at: datetime | None,
    completed_at: datetime | None,
) -> None:
    key = (person.email, training.source, training.external_id)
    assignment = assignments.get(key)
    if assignment is None:
        assignment = Assignment(person=person, training=training, assigned_at=assigned_at)
        session.add(assignment)
        assignments[key] = assignment
    else:
        assignment.assigned_at = min(assignment.assigned_at, assigned_at)
    if due_at is not None:
        assignment.due_at = due_at
    if completed_at is not None and assignment.completed_at is None:
        assignment.completed_at = completed_at


def _assignments_by_key(session: Session) -> dict[tuple[str, str, str], Assignment]:
    return {
        (a.person.email, a.training.source, a.training.external_id): a
        for a in session.scalars(select(Assignment))
    }


def _import_hris(session: Session, reader: csv.DictReader, report: ImportReport) -> None:
    people = _people_by_email(session)
    for line, row in _iter_rows(reader, report):
        try:
            email = _email(row, "email")
            name = _text(row, "name", required=True)
            manager = _optional_email(row, "manager_email")
            if manager == email:
                raise ValueError("manager_email cannot be the same as email")
        except ValueError as exc:
            report.reject(line, str(exc))
            continue

        person = people.get(email)
        if person is None:
            person = Person(email=email)
            session.add(person)
            people[email] = person
        person.name = name
        person.title = _text(row, "title")
        person.team = _text(row, "team")
        person.manager_email = manager
        report.imported += 1


def _import_assignments(session: Session, reader: csv.DictReader, report: ImportReport) -> None:
    people = _people_by_email(session)
    trainings = {(t.source, t.external_id): t for t in session.scalars(select(Training))}
    assignments = _assignments_by_key(session)
    for line, row in _iter_rows(reader, report):
        try:
            source = _text(row, "source", required=True).lower()
            if source not in ASSIGNMENT_SOURCES:
                raise ValueError(f"source must be one of: {', '.join(ASSIGNMENT_SOURCES)}")
            external_id = _text(row, "external_id", required=True)
            person = _known_person(people, row)
            assigned_at = _timestamp(row, "assigned_at", required=True)
            due_at = _timestamp(row, "due_at")
            completed_at = _timestamp(row, "completed_at")
            _check_completion(assigned_at, completed_at)
        except ValueError as exc:
            report.reject(line, str(exc))
            continue

        training = _upsert_training(
            session, trainings, source, external_id, _text(row, "title"), _text(row, "kind")
        )
        _upsert_assignment(session, assignments, person, training, assigned_at, due_at, completed_at)
        report.imported += 1


def _import_zoom(session: Session, reader: csv.DictReader, report: ImportReport) -> None:
    people = _people_by_email(session)
    trainings = {(t.source, t.external_id): t for t in session.scalars(select(Training))}
    assignments = _assignments_by_key(session)
    now = utcnow()
    for line, row in _iter_rows(reader, report):
        try:
            meeting_id = _text(row, "meeting_id", required=True)
            person = _known_person(people, row)
            attended_at = _timestamp(row, "attended_at")
            assigned_at = _timestamp(row, "assigned_at") or attended_at or now
            _check_completion(assigned_at, attended_at)
        except ValueError as exc:
            report.reject(line, str(exc))
            continue

        training = _upsert_training(
            session, trainings, "zoom", meeting_id, _text(row, "meeting_title"), "live_session"
        )
        _upsert_assignment(session, assignments, person, training, assigned_at, None, attended_at)
        report.imported += 1


IMPORTERS: dict[str, Callable[[Session, csv.DictReader, ImportReport], None]] = {
    "hris": _import_hris,
    "assignments": _import_assignments,
    "zoom": _import_zoom,
}


def run_import(session: Session, kind: str, content: bytes) -> ImportReport:
    if kind not in IMPORTERS:
        raise ImportFormatError(f"Unknown import type: {kind}")
    reader = _read_rows(kind, content)
    report = ImportReport(kind=kind)
    try:
        IMPORTERS[kind](session, reader, report)
        session.commit()
    except csv.Error as exc:
        session.rollback()
        raise ImportFormatError(f"Could not parse the CSV: {exc}") from exc
    except Exception:
        session.rollback()
        raise
    return report
