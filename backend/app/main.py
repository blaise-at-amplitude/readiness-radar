from __future__ import annotations

from collections import Counter
from collections.abc import Iterator
from datetime import datetime

from fastapi import APIRouter, Depends, FastAPI, HTTPException, Request, UploadFile
from sqlalchemy import select
from sqlalchemy.orm import Session

from .config import Settings, get_settings
from .db import Base, make_engine, make_session_factory
from .importers import IMPORT_KINDS, ImportFormatError, run_import
from .metrics import Stats, status_of, summarize, elapsed_days
from .models import Assignment, Person
from .rbac import Role, Viewer, resolve_viewer
from .schemas import (
    AssignmentOut,
    BenchmarkOut,
    DashboardOut,
    DevPeopleOut,
    DevPersonOut,
    ImportReportOut,
    MeOut,
    PersonDetailOut,
    PersonOut,
    PersonRowOut,
    RowErrorOut,
    TeamOut,
    WorkdayStatusOut,
    WorkdaySyncOut,
    stats_out,
)
from .services import load_assignments, load_people
from .util import normalize_email, to_iso, utcnow
from .workday import WorkdayError, sync_workday

MAX_UPLOAD_BYTES = 5 * 1024 * 1024

router = APIRouter(prefix="/api")


def get_db(request: Request) -> Iterator[Session]:
    with request.app.state.session_factory() as session:
        yield session


def get_viewer(request: Request, db: Session = Depends(get_db)) -> Viewer:
    settings: Settings = request.app.state.settings
    raw = request.headers.get(settings.identity_header, "")
    try:
        email = normalize_email(raw)
    except ValueError:
        raise HTTPException(status_code=401, detail="Sign in to view Readiness Radar.") from None
    viewer = resolve_viewer(db, email, settings.admin_emails)
    if viewer is None:
        raise HTTPException(
            status_code=403,
            detail="Your account is not in the people directory. Ask an admin to re-run the HRIS import.",
        )
    return viewer


def _require(allowed: bool, detail: str) -> None:
    if not allowed:
        raise HTTPException(status_code=403, detail=detail)


def _team_label(person: Person) -> str:
    return person.team or "Unassigned"


def _sort_key(stats_rate: float | None, name: str) -> tuple[bool, float, str]:
    return (stats_rate is None, -(stats_rate or 0.0), name)


def _person_rows(
    people: list[Person],
    assignments: list[Assignment],
    viewer: Viewer,
    now: datetime,
) -> list[PersonRowOut]:
    by_person = summarize(assignments, now, key=lambda a: a.person.email)
    rows: list[PersonRowOut] = []
    for person in people:
        if person.email == viewer.email:
            relationship = "self"
        elif person.email in viewer.direct_report_emails:
            relationship = "direct_report"
        else:
            relationship = "other"
        rows.append(
            PersonRowOut(
                **PersonOut.model_validate(person).model_dump(),
                relationship=relationship,
                stats=stats_out(by_person.get(person.email, Stats())),
            )
        )
    return rows


def _assignment_out(assignment: Assignment, now: datetime) -> AssignmentOut:
    return AssignmentOut(
        source=assignment.training.source,
        external_id=assignment.training.external_id,
        title=assignment.training.title,
        kind=assignment.training.kind,
        assigned_at=to_iso(assignment.assigned_at) or "",
        due_at=to_iso(assignment.due_at),
        completed_at=to_iso(assignment.completed_at),
        status=status_of(assignment, now),
        days_to_complete=elapsed_days(assignment),
    )


@router.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


@router.get("/me", response_model=MeOut)
def me(viewer: Viewer = Depends(get_viewer)) -> MeOut:
    return MeOut(
        email=viewer.email,
        name=viewer.name,
        role=viewer.role.value,
        direct_report_count=len(viewer.direct_report_emails),
        can_view_benchmark=viewer.can_view_benchmark,
        can_import=viewer.can_import,
    )


@router.get("/dev/people", response_model=DevPeopleOut)
def dev_people(request: Request, db: Session = Depends(get_db)) -> DevPeopleOut:
    settings: Settings = request.app.state.settings
    if not settings.dev_login:
        raise HTTPException(status_code=404, detail="Not found")
    people = load_people(db)
    admins = [p.email for p in people if p.email in settings.admin_emails]
    default_email = admins[0] if admins else (people[0].email if people else "")
    return DevPeopleOut(
        default_email=default_email,
        people=[DevPersonOut(email=p.email, name=p.name, title=p.title) for p in people],
    )


@router.get("/dashboard", response_model=DashboardOut)
def dashboard(viewer: Viewer = Depends(get_viewer), db: Session = Depends(get_db)) -> DashboardOut:
    if viewer.role is Role.ADMIN:
        scope, emails = "company", None
    elif viewer.role is Role.MANAGER:
        scope, emails = "team", {viewer.email, *viewer.direct_report_emails}
    else:
        scope, emails = "self", {viewer.email}
    now = utcnow()
    people = load_people(db, emails)
    assignments = load_assignments(db, emails)
    return DashboardOut(
        generated_at=to_iso(now) or "",
        scope=scope,
        people=_person_rows(people, assignments, viewer, now),
    )


@router.get("/benchmark", response_model=BenchmarkOut)
def benchmark(viewer: Viewer = Depends(get_viewer), db: Session = Depends(get_db)) -> BenchmarkOut:
    _require(viewer.can_view_benchmark, "The company benchmark is available to managers and admins.")
    now = utcnow()
    people = load_people(db)
    assignments = load_assignments(db)

    rows = _person_rows(people, assignments, viewer, now)
    rows.sort(key=lambda r: _sort_key(r.stats.completion_rate, r.name))

    company = Stats()
    for assignment in assignments:
        company.add(assignment, now)
    by_source = summarize(assignments, now, key=lambda a: a.training.source)
    by_team = summarize(assignments, now, key=lambda a: _team_label(a.person))
    headcount = Counter(_team_label(p) for p in people)
    teams = [
        TeamOut(team=team, headcount=headcount[team], stats=stats_out(by_team.get(team, Stats())))
        for team in headcount
    ]
    teams.sort(key=lambda t: _sort_key(t.stats.completion_rate, t.team))

    return BenchmarkOut(
        generated_at=to_iso(now) or "",
        company=stats_out(company),
        by_source={source: stats_out(stats) for source, stats in sorted(by_source.items())},
        teams=teams,
        people=rows,
    )


@router.get("/people/{email}", response_model=PersonDetailOut)
def person_detail(email: str, viewer: Viewer = Depends(get_viewer), db: Session = Depends(get_db)) -> PersonDetailOut:
    not_found = HTTPException(status_code=404, detail="Person not found")
    try:
        target = normalize_email(email)
    except ValueError:
        raise not_found from None
    if not viewer.can_view(target):
        raise not_found
    person = db.scalar(select(Person).where(Person.email == target))
    if person is None:
        raise not_found

    now = utcnow()
    assignments = load_assignments(db, {target})
    stats = Stats()
    for assignment in assignments:
        stats.add(assignment, now)
    assignments.sort(
        key=lambda a: (a.completed_at is not None, a.due_at or datetime.max, a.training.title)
    )
    return PersonDetailOut(
        person=PersonOut.model_validate(person),
        stats=stats_out(stats),
        assignments=[_assignment_out(a, now) for a in assignments],
    )


@router.post("/imports/{kind}", response_model=ImportReportOut)
def run_import_route(
    kind: str,
    file: UploadFile,
    viewer: Viewer = Depends(get_viewer),
    db: Session = Depends(get_db),
) -> ImportReportOut:
    _require(viewer.can_import, "Only admins can import data.")
    if kind not in IMPORT_KINDS:
        raise HTTPException(status_code=404, detail=f"Unknown import type: {kind}")
    content = file.file.read(MAX_UPLOAD_BYTES + 1)
    if len(content) > MAX_UPLOAD_BYTES:
        raise HTTPException(status_code=413, detail="The file is larger than 5 MB.")
    try:
        report = run_import(db, kind, content)
    except ImportFormatError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return ImportReportOut(
        kind=report.kind,
        rows=report.rows,
        imported=report.imported,
        skipped=report.skipped,
        errors=[RowErrorOut(line=e.line, message=e.message) for e in report.errors],
    )


@router.get("/workday/status", response_model=WorkdayStatusOut)
def workday_status(request: Request, viewer: Viewer = Depends(get_viewer)) -> WorkdayStatusOut:
    _require(viewer.can_import, "Only admins can manage the Workday connection.")
    config = request.app.state.settings.workday
    return WorkdayStatusOut(
        configured=config.configured,
        missing=config.missing,
        root_email=config.root_email.strip().lower() or None,
        depth=config.depth,
    )


@router.post("/workday/sync", response_model=WorkdaySyncOut)
def workday_sync(
    request: Request,
    viewer: Viewer = Depends(get_viewer),
    db: Session = Depends(get_db),
) -> WorkdaySyncOut:
    _require(viewer.can_import, "Only admins can sync from Workday.")
    transport = getattr(request.app.state, "workday_transport", None)
    try:
        result = sync_workday(db, request.app.state.settings.workday, transport)
    except WorkdayError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc
    return WorkdaySyncOut(
        fetched=result.fetched,
        unreadable_rows=result.unreadable_rows,
        selected=result.selected,
        imported=result.report.imported,
        skipped=result.report.skipped,
        errors=[RowErrorOut(line=e.line, message=e.message) for e in result.report.errors],
    )


def create_app(settings: Settings | None = None) -> FastAPI:
    settings = settings or get_settings()
    engine = make_engine(settings.database_url)
    Base.metadata.create_all(engine)

    app = FastAPI(title="Readiness Radar API", version="0.1.0")
    app.state.settings = settings
    app.state.session_factory = make_session_factory(engine)
    app.include_router(router)
    return app
