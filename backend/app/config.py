from __future__ import annotations

import os
from dataclasses import dataclass, field
from functools import lru_cache
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parent.parent

WORKDAY_FIELDS = ("email", "name", "title", "team", "manager_email")


def _split_list(value: str) -> tuple[str, ...]:
    return tuple(item.strip().lower() for item in value.split(",") if item.strip())


@dataclass(frozen=True)
class WorkdaySettings:
    report_url: str = ""
    username: str = ""
    password: str = field(default="", repr=False)
    root_email: str = ""
    depth: str = "all"
    field_names: dict[str, str] = field(default_factory=lambda: {name: name for name in WORKDAY_FIELDS})

    @property
    def missing(self) -> list[str]:
        required = {
            "RADAR_WORKDAY_REPORT_URL": self.report_url,
            "RADAR_WORKDAY_USERNAME": self.username,
            "RADAR_WORKDAY_PASSWORD": self.password,
            "RADAR_WORKDAY_ROOT_EMAIL": self.root_email,
        }
        return [name for name, value in required.items() if not value]

    @property
    def configured(self) -> bool:
        return not self.missing


@dataclass(frozen=True)
class Settings:
    database_url: str
    identity_header: str
    admin_emails: frozenset[str]
    dev_login: bool
    workday: WorkdaySettings = field(default_factory=WorkdaySettings)


def _workday_from_env() -> WorkdaySettings:
    depth = os.getenv("RADAR_WORKDAY_DEPTH", "all").strip().lower()
    return WorkdaySettings(
        report_url=os.getenv("RADAR_WORKDAY_REPORT_URL", "").strip(),
        username=os.getenv("RADAR_WORKDAY_USERNAME", "").strip(),
        password=os.getenv("RADAR_WORKDAY_PASSWORD", ""),
        root_email=os.getenv("RADAR_WORKDAY_ROOT_EMAIL", "").strip().lower(),
        depth=depth if depth in ("all", "direct") else "all",
        field_names={
            name: os.getenv(f"RADAR_WORKDAY_FIELD_{name.upper()}", name).strip() or name
            for name in WORKDAY_FIELDS
        },
    )


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    default_db = f"sqlite:///{BACKEND_DIR / 'data' / 'radar.db'}"
    return Settings(
        database_url=os.getenv("RADAR_DATABASE_URL", default_db),
        identity_header=os.getenv("RADAR_IDENTITY_HEADER", "X-Auth-Email").strip(),
        admin_emails=frozenset(_split_list(os.getenv("RADAR_ADMIN_EMAILS", ""))),
        dev_login=os.getenv("RADAR_DEV_LOGIN", "0") == "1",
        workday=_workday_from_env(),
    )
