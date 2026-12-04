from __future__ import annotations

from collections.abc import Collection

from sqlalchemy import select
from sqlalchemy.orm import Session

from .models import Assignment, Person


def load_people(session: Session, emails: Collection[str] | None = None) -> list[Person]:
    statement = select(Person).order_by(Person.name)
    if emails is not None:
        statement = statement.where(Person.email.in_(list(emails)))
    return list(session.scalars(statement))


def load_assignments(session: Session, emails: Collection[str] | None = None) -> list[Assignment]:
    statement = select(Assignment)
    if emails is not None:
        statement = statement.join(Assignment.person).where(Person.email.in_(list(emails)))
    return list(session.scalars(statement))
