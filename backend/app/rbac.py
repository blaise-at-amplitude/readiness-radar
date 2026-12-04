from __future__ import annotations

from dataclasses import dataclass
from enum import StrEnum

from sqlalchemy import select
from sqlalchemy.orm import Session

from .models import Person


class Role(StrEnum):
    EMPLOYEE = "employee"
    MANAGER = "manager"
    ADMIN = "admin"


@dataclass(frozen=True)
class Viewer:
    email: str
    name: str
    role: Role
    direct_report_emails: frozenset[str]

    def can_view(self, email: str) -> bool:
        if self.role is Role.ADMIN:
            return True
        return email == self.email or email in self.direct_report_emails

    @property
    def can_view_benchmark(self) -> bool:
        return self.role in (Role.MANAGER, Role.ADMIN)

    @property
    def can_import(self) -> bool:
        return self.role is Role.ADMIN


def resolve_viewer(session: Session, email: str, admin_emails: frozenset[str]) -> Viewer | None:
    person = session.scalar(select(Person).where(Person.email == email))
    if person is None:
        return None
    reports = frozenset(session.scalars(select(Person.email).where(Person.manager_email == email)))
    if email in admin_emails:
        role = Role.ADMIN
    elif reports:
        role = Role.MANAGER
    else:
        role = Role.EMPLOYEE
    return Viewer(email=email, name=person.name, role=role, direct_report_emails=reports)
