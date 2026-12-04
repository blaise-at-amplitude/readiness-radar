import pytest
from fastapi.testclient import TestClient

from app.config import Settings
from app.importers import run_import
from app.main import create_app

ADA = "ada@example.com"
MIA = "mia@example.com"
BO = "bo@example.com"
CY = "cy@example.com"
DEE = "dee@example.com"
ELI = "eli@example.com"

HRIS = b"""email,name,title,team,manager_email
ada@example.com,Ada Lovelace,VP,Enablement,
mia@example.com,Mia Chen,Manager,Enablement,ada@example.com
bo@example.com,Bo Park,Specialist,Enablement,mia@example.com
cy@example.com,Cy Ortiz,Specialist,Enablement,mia@example.com
dee@example.com,Dee Patel,Manager,Sales Engineering,ada@example.com
eli@example.com,Eli Novak,Engineer,Sales Engineering,dee@example.com
"""

ASSIGNMENTS = b"""source,external_id,title,kind,email,assigned_at,due_at,completed_at
yoodli,pm-101,PM basics,roleplay,bo@example.com,2025-01-01,2025-01-31,2025-01-03T00:00:00Z
spekit,onboard,Onboarding,content,bo@example.com,2025-01-01,2025-01-15,
spekit,onboard,Onboarding,content,cy@example.com,2025-01-01,2099-12-31,
spekit,onboard,Onboarding,content,eli@example.com,2025-01-01,2025-01-15,2025-01-02T00:00:00Z
"""


@pytest.fixture
def client(tmp_path):
    settings = Settings(
        database_url=f"sqlite:///{tmp_path / 'api.db'}",
        identity_header="X-Auth-Email",
        admin_emails=frozenset({ADA}),
        dev_login=True,
    )
    app = create_app(settings)
    with app.state.session_factory() as session:
        run_import(session, "hris", HRIS)
        run_import(session, "assignments", ASSIGNMENTS)
    with TestClient(app) as test_client:
        yield test_client


def as_user(email: str) -> dict[str, str]:
    return {"X-Auth-Email": email}


def test_requests_without_identity_are_unauthorized(client):
    assert client.get("/api/me").status_code == 401


def test_unknown_people_are_forbidden(client):
    assert client.get("/api/me", headers=as_user("stranger@example.com")).status_code == 403


def test_roles_are_derived_from_the_directory(client):
    assert client.get("/api/me", headers=as_user(ADA)).json()["role"] == "admin"
    mia = client.get("/api/me", headers=as_user(MIA)).json()
    assert mia["role"] == "manager"
    assert mia["direct_report_count"] == 2
    assert client.get("/api/me", headers=as_user(BO)).json()["role"] == "employee"


def test_manager_dashboard_covers_self_and_direct_reports_only(client):
    body = client.get("/api/dashboard", headers=as_user(MIA)).json()
    emails = {row["email"] for row in body["people"]}

    assert body["scope"] == "team"
    assert emails == {MIA, BO, CY}


def test_manager_dashboard_reports_completion_stats(client):
    body = client.get("/api/dashboard", headers=as_user(MIA)).json()
    bo = next(row for row in body["people"] if row["email"] == BO)

    assert bo["relationship"] == "direct_report"
    assert bo["stats"]["assigned"] == 2
    assert bo["stats"]["completed"] == 1
    assert bo["stats"]["overdue"] == 1
    assert bo["stats"]["completion_rate"] == 0.5
    assert bo["stats"]["median_days_to_complete"] == 2.0


def test_employee_sees_only_self(client):
    body = client.get("/api/dashboard", headers=as_user(BO)).json()

    assert body["scope"] == "self"
    assert [row["email"] for row in body["people"]] == [BO]


def test_manager_cannot_open_someone_outside_their_team(client):
    assert client.get(f"/api/people/{ELI}", headers=as_user(MIA)).status_code == 404
    assert client.get(f"/api/people/{CY}", headers=as_user(BO)).status_code == 404


def test_manager_can_open_a_direct_report(client):
    body = client.get(f"/api/people/{BO}", headers=as_user(MIA)).json()

    assert body["person"]["email"] == BO
    statuses = {a["external_id"]: a["status"] for a in body["assignments"]}
    assert statuses == {"pm-101": "completed", "onboard": "overdue"}


def test_benchmark_is_company_wide_for_managers(client):
    body = client.get("/api/benchmark", headers=as_user(MIA)).json()

    assert {row["email"] for row in body["people"]} == {ADA, MIA, BO, CY, DEE, ELI}
    assert body["company"]["assigned"] == 4
    assert body["company"]["completed"] == 2
    assert {team["team"] for team in body["teams"]} == {"Enablement", "Sales Engineering"}


def test_benchmark_is_hidden_from_employees(client):
    assert client.get("/api/benchmark", headers=as_user(BO)).status_code == 403


def test_only_admins_can_import(client):
    csv_file = ("hris.csv", HRIS, "text/csv")

    assert client.post("/api/imports/hris", headers=as_user(MIA), files={"file": csv_file}).status_code == 403

    response = client.post("/api/imports/hris", headers=as_user(ADA), files={"file": csv_file})
    assert response.status_code == 200
    assert response.json()["imported"] == 6


def test_import_rejects_unknown_kinds_and_bad_csv(client):
    csv_file = ("bad.csv", b"foo\n1\n", "text/csv")

    assert client.post("/api/imports/nope", headers=as_user(ADA), files={"file": csv_file}).status_code == 404
    response = client.post("/api/imports/zoom", headers=as_user(ADA), files={"file": csv_file})
    assert response.status_code == 400
    assert "meeting_id" in response.json()["detail"]


def test_dev_people_lists_directory_with_admin_default(client):
    body = client.get("/api/dev/people").json()

    assert body["default_email"] == ADA
    assert len(body["people"]) == 6
