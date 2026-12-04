from __future__ import annotations

import os
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parent.parent


def _split_list(value: str) -> tuple[str, ...]:
    return tuple(item.strip().lower() for item in value.split(",") if item.strip())


@dataclass(frozen=True)
class Settings:
    database_url: str
    identity_header: str
    admin_emails: frozenset[str]
    dev_login: bool


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    default_db = f"sqlite:///{BACKEND_DIR / 'data' / 'radar.db'}"
    return Settings(
        database_url=os.getenv("RADAR_DATABASE_URL", default_db),
        identity_header=os.getenv("RADAR_IDENTITY_HEADER", "X-Auth-Email").strip(),
        admin_emails=frozenset(_split_list(os.getenv("RADAR_ADMIN_EMAILS", ""))),
        dev_login=os.getenv("RADAR_DEV_LOGIN", "0") == "1",
    )
