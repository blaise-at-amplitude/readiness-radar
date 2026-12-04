from pydantic import BaseModel, ConfigDict

from .metrics import Stats


class StatsOut(BaseModel):
    assigned: int
    completed: int
    overdue: int
    completion_rate: float | None
    median_days_to_complete: float | None


def stats_out(stats: Stats) -> StatsOut:
    rate = stats.completion_rate
    return StatsOut(
        assigned=stats.assigned,
        completed=stats.completed,
        overdue=stats.overdue,
        completion_rate=round(rate, 3) if rate is not None else None,
        median_days_to_complete=stats.median_days_to_complete,
    )


class MeOut(BaseModel):
    email: str
    name: str
    role: str
    direct_report_count: int
    can_view_benchmark: bool
    can_import: bool


class PersonOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    email: str
    name: str
    title: str
    team: str
    manager_email: str | None


class PersonRowOut(PersonOut):
    relationship: str
    stats: StatsOut


class DashboardOut(BaseModel):
    generated_at: str
    scope: str
    people: list[PersonRowOut]


class TeamOut(BaseModel):
    team: str
    headcount: int
    stats: StatsOut


class BenchmarkOut(BaseModel):
    generated_at: str
    company: StatsOut
    by_source: dict[str, StatsOut]
    teams: list[TeamOut]
    people: list[PersonRowOut]


class AssignmentOut(BaseModel):
    source: str
    external_id: str
    title: str
    kind: str
    assigned_at: str
    due_at: str | None
    completed_at: str | None
    status: str
    days_to_complete: float | None


class PersonDetailOut(BaseModel):
    person: PersonOut
    stats: StatsOut
    assignments: list[AssignmentOut]


class DevPersonOut(BaseModel):
    email: str
    name: str
    title: str


class DevPeopleOut(BaseModel):
    default_email: str
    people: list[DevPersonOut]


class RowErrorOut(BaseModel):
    line: int
    message: str


class ImportReportOut(BaseModel):
    kind: str
    rows: int
    imported: int
    skipped: int
    errors: list[RowErrorOut]


class WorkdayStatusOut(BaseModel):
    configured: bool
    missing: list[str]
    root_email: str | None
    depth: str


class WorkdaySyncOut(BaseModel):
    fetched: int
    unreadable_rows: int
    selected: int
    imported: int
    skipped: int
    errors: list[RowErrorOut]
