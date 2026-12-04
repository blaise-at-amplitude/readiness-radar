from __future__ import annotations

import csv
import io
from collections import defaultdict
from dataclasses import dataclass
from typing import Any
from urllib.parse import parse_qsl, urlencode, urlparse, urlunparse

import httpx
from sqlalchemy.orm import Session

from .config import WORKDAY_FIELDS, WorkdaySettings
from .importers import ImportReport, run_import
from .util import normalize_email

REQUEST_TIMEOUT_SECONDS = 60.0


class WorkdayError(Exception):
    """Workday could not be reached, rejected the request, or returned unusable data."""

    def __init__(self, message: str, status_code: int = 502) -> None:
        super().__init__(message)
        self.status_code = status_code


@dataclass
class WorkdaySyncResult:
    fetched: int
    unreadable_rows: int
    selected: int
    report: ImportReport


Person = dict[str, str]


def _report_url(raw: str) -> str:
    parsed = urlparse(raw)
    if parsed.scheme != "https" or not parsed.netloc:
        raise WorkdayError("RADAR_WORKDAY_REPORT_URL must be an https:// address.", status_code=400)
    query = dict(parse_qsl(parsed.query, keep_blank_values=True))
    query["format"] = "json"
    return urlunparse(parsed._replace(query=urlencode(query)))


def _text(value: Any) -> str:
    if value is None:
        return ""
    if isinstance(value, str):
        return value.strip()
    if isinstance(value, (int, float)):
        return str(value)
    if isinstance(value, dict):
        return _text(value.get("Descriptor") or value.get("descriptor"))
    if isinstance(value, list):
        return _text(value[0]) if value else ""
    return ""


def fetch_rows(config: WorkdaySettings, transport: httpx.BaseTransport | None = None) -> list[dict[str, Any]]:
    url = _report_url(config.report_url)
    try:
        with httpx.Client(
            transport=transport,
            timeout=REQUEST_TIMEOUT_SECONDS,
            auth=(config.username, config.password),
            follow_redirects=False,
        ) as client:
            response = client.get(url, headers={"Accept": "application/json"})
    except httpx.HTTPError as exc:
        raise WorkdayError("Could not reach Workday. Check the report URL and network access.") from exc

    if response.status_code in (401, 403):
        raise WorkdayError("Workday rejected the credentials, or the integration user cannot read this report.")
    if response.status_code != 200:
        raise WorkdayError(f"Workday returned HTTP {response.status_code} for the report.")
    try:
        body = response.json()
    except ValueError as exc:
        raise WorkdayError(
            "Workday did not return JSON. Check that the report is enabled as a web service and the URL is correct."
        ) from exc
    entries = body.get("Report_Entry") if isinstance(body, dict) else None
    if not isinstance(entries, list):
        raise WorkdayError("The Workday response had no Report_Entry rows. Check the report output.")
    return [entry for entry in entries if isinstance(entry, dict)]


def map_people(rows: list[dict[str, Any]], field_names: dict[str, str]) -> tuple[list[Person], int]:
    people: dict[str, Person] = {}
    unreadable = 0
    for row in rows:
        values = {name: _text(row.get(field_names[name])) for name in WORKDAY_FIELDS}
        try:
            email = normalize_email(values["email"])
            manager = normalize_email(values["manager_email"]) if values["manager_email"] else ""
        except ValueError:
            unreadable += 1
            continue
        if not values["name"]:
            unreadable += 1
            continue
        people[email] = {
            "email": email,
            "name": values["name"],
            "title": values["title"],
            "team": values["team"],
            "manager_email": "" if manager == email else manager,
        }
    return list(people.values()), unreadable


def select_subtree(people: list[Person], root_email: str, depth: str) -> list[Person]:
    by_email = {person["email"]: person for person in people}
    root = by_email.get(root_email)
    if root is None:
        raise WorkdayError(
            f"{root_email} was not found in the Workday report. "
            "Check RADAR_WORKDAY_ROOT_EMAIL and that the report includes that person.",
            status_code=422,
        )
    reports: dict[str, list[str]] = defaultdict(list)
    for person in people:
        if person["manager_email"]:
            reports[person["manager_email"]].append(person["email"])

    selected = [root]
    seen = {root_email}
    frontier = [root_email]
    while frontier:
        next_frontier: list[str] = []
        for manager in frontier:
            for email in reports.get(manager, []):
                if email not in seen:
                    seen.add(email)
                    selected.append(by_email[email])
                    next_frontier.append(email)
        if depth == "direct":
            break
        frontier = next_frontier
    return selected


def _to_hris_csv(people: list[Person]) -> bytes:
    buffer = io.StringIO()
    writer = csv.DictWriter(buffer, fieldnames=list(WORKDAY_FIELDS), lineterminator="\n")
    writer.writeheader()
    writer.writerows(people)
    return buffer.getvalue().encode("utf-8")


def sync_workday(
    session: Session,
    config: WorkdaySettings,
    transport: httpx.BaseTransport | None = None,
) -> WorkdaySyncResult:
    if not config.configured:
        raise WorkdayError(f"Workday is not configured. Missing: {', '.join(config.missing)}.", status_code=400)
    try:
        root_email = normalize_email(config.root_email)
    except ValueError as exc:
        raise WorkdayError("RADAR_WORKDAY_ROOT_EMAIL must be a valid email address.", status_code=400) from exc
    rows = fetch_rows(config, transport)
    people, unreadable = map_people(rows, config.field_names)
    selected = select_subtree(people, root_email, config.depth)
    report = run_import(session, "hris", _to_hris_csv(selected))
    return WorkdaySyncResult(fetched=len(rows), unreadable_rows=unreadable, selected=len(selected), report=report)


def main() -> None:
    from .config import get_settings
    from .db import Base, make_engine, make_session_factory

    settings = get_settings()
    engine = make_engine(settings.database_url)
    Base.metadata.create_all(engine)
    with make_session_factory(engine)() as session:
        try:
            result = sync_workday(session, settings.workday)
        except WorkdayError as exc:
            raise SystemExit(f"Workday sync failed: {exc}") from exc
    print(
        f"Workday: {result.fetched} rows fetched, {result.selected} people under "
        f"{settings.workday.root_email}, imported {result.report.imported}, skipped {result.report.skipped}"
    )


if __name__ == "__main__":
    main()
