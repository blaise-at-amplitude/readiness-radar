from __future__ import annotations

from collections import defaultdict
from collections.abc import Callable, Iterable
from dataclasses import dataclass, field
from datetime import datetime
from statistics import median

from .models import Assignment

SECONDS_PER_DAY = 86400


def elapsed_days(assignment: Assignment) -> float | None:
    if assignment.completed_at is None:
        return None
    return round((assignment.completed_at - assignment.assigned_at).total_seconds() / SECONDS_PER_DAY, 1)


def status_of(assignment: Assignment, now: datetime) -> str:
    if assignment.completed_at is not None:
        return "completed"
    if assignment.due_at is not None and assignment.due_at < now:
        return "overdue"
    return "open"


@dataclass
class Stats:
    assigned: int = 0
    completed: int = 0
    overdue: int = 0
    durations_days: list[float] = field(default_factory=list)

    def add(self, assignment: Assignment, now: datetime) -> None:
        self.assigned += 1
        status = status_of(assignment, now)
        if status == "completed":
            self.completed += 1
            days = elapsed_days(assignment)
            if days is not None:
                self.durations_days.append(days)
        elif status == "overdue":
            self.overdue += 1

    @property
    def completion_rate(self) -> float | None:
        return self.completed / self.assigned if self.assigned else None

    @property
    def median_days_to_complete(self) -> float | None:
        return round(median(self.durations_days), 1) if self.durations_days else None


def summarize(
    assignments: Iterable[Assignment],
    now: datetime,
    key: Callable[[Assignment], str],
) -> dict[str, Stats]:
    grouped: dict[str, Stats] = defaultdict(Stats)
    for assignment in assignments:
        grouped[key(assignment)].add(assignment, now)
    return dict(grouped)
