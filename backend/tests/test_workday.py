import base64

import httpx
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from app.config import Settings, WorkdaySettings
from app.db import Base, make_engine, make_session_factory
from app.importers import run_import
from app.main import create_app
from app.models import Person
from app.workday import WorkdayError, fetch_rows, map_people, select_subtree, sync_workday

REPORT_URL = "https://wd2-impl.example.com/ccx/service/customreport2/acme/isu/Readiness_Radar_Workers"
CONFIG = WorkdaySettings(
    report_url=REPORT_URL,
    username="ISU_readiness",
    password="s3cret-value",
    root_email="Nate.Crooks@example.com",
)


def worker(email, name, manager="", title="Analyst", team="Revenue"):
    return {"email": email, "name": name, "title": title, "team": team, "manager_email": manager}


ROWS = [
    worker("vp@example.com", "Vera Prior", title="VP"),
    worker("nate.crooks@example.com", "Nate Crooks", "vp@example.com", title="Director"),
    worker("a@example.com", "Avery Lane", "nate.crooks@example.com"),
    worker("b@example.com", "Blake Moss", "nate.crooks@example.com"),
    worker("c@example.com", "Casey Reed", "a@example.com"),
    worker("d@example.com", "Drew Hart", "c@example.com"),
    worker("outsider@example.com", "Olive Outside", "vp@example.com"),
    {"email": "", "name": "No Email", "manager_email": "a@example.com"},
    {"email": "noname@example.com", "name": "", "manager_email": "a@example.com"},
]


def report_transport(rows=ROWS, status=200, seen=None):
    def handler(request: httpx.Request) -> httpx.Response:
        if seen is not None:
            seen.append(request)
        if status != 200:
            return httpx.Response(status)
        return httpx.Response(200, json={"Report_Entry": rows})

    return httpx.MockTransport(handler)


def emails(people):
    return sorted(person["email"] for person in people)


def test_request_uses_basic_auth_and_json_format():
    seen = []
    fetch_rows(CONFIG, report_transport(seen=seen))

    request = seen[0]
    assert request.url.params["format"] == "json"
    expected = base64.b64encode(b"ISU_readiness:s3cret-value").decode()
    assert request.headers["authorization"] == f"Basic {expected}"
    assert "s3cret-value" not in str(request.url)


def test_existing_report_query_parameters_are_kept_and_format_is_forced_to_json():
    seen = []
    config = WorkdaySettings(
        report_url=f"{REPORT_URL}?Include_Terminated=0&format=csv", username="u", password="p", root_email="x@e.com"
    )
    fetch_rows(config, report_transport(seen=seen))

    assert seen[0].url.params["format"] == "json"
    assert seen[0].url.params["Include_Terminated"] == "0"


def test_http_report_urls_are_rejected():
    config = WorkdaySettings(report_url="http://example.com/r", username="u", password="p", root_email="x@e.com")
    with pytest.raises(WorkdayError, match="https"):
        fetch_rows(config, report_transport())


def test_all_levels_returns_the_whole_organization_under_the_root():
    people, unreadable = map_people(ROWS, {n: n for n in ("email", "name", "title", "team", "manager_email")})
    selected = select_subtree(people, "nate.crooks@example.com", "all")

    assert unreadable == 2
    assert emails(selected) == [
        "a@example.com",
        "b@example.com",
        "c@example.com",
        "d@example.com",
        "nate.crooks@example.com",
    ]


def test_direct_depth_returns_only_the_root_and_direct_reports():
    people, _ = map_people(ROWS, {n: n for n in ("email", "name", "title", "team", "manager_email")})
    selected = select_subtree(people, "nate.crooks@example.com", "direct")

    assert emails(selected) == ["a@example.com", "b@example.com", "nate.crooks@example.com"]


def test_reporting_cycles_do_not_loop_forever():
    rows = [
        worker("nate.crooks@example.com", "Nate Crooks", "d@example.com"),
        worker("a@example.com", "Avery Lane", "nate.crooks@example.com"),
        worker("d@example.com", "Drew Hart", "a@example.com"),
    ]
    people, _ = map_people(rows, {n: n for n in ("email", "name", "title", "team", "manager_email")})

    assert emails(select_subtree(people, "nate.crooks@example.com", "all")) == [
        "a@example.com",
        "d@example.com",
        "nate.crooks@example.com",
    ]


def test_missing_root_person_is_a_clear_error():
    people, _ = map_people(ROWS, {n: n for n in ("email", "name", "title", "team", "manager_email")})
    with pytest.raises(WorkdayError, match="was not found") as caught:
        select_subtree(people, "ghost@example.com", "all")
    assert caught.value.status_code == 422


def test_reference_fields_use_their_descriptor():
    rows = [
        {
            "email": "a@example.com",
            "name": "Avery Lane",
            "title": [{"Descriptor": "Senior Analyst"}],
            "team": {"Descriptor": "Revenue Operations"},
            "manager_email": "",
        }
    ]
    people, _ = map_people(rows, {n: n for n in ("email", "name", "title", "team", "manager_email")})

    assert people[0]["title"] == "Senior Analyst"
    assert people[0]["team"] == "Revenue Operations"


def test_custom_report_column_names_are_supported():
    rows = [{"Work_Email": "a@example.com", "Legal_Name": "Avery Lane", "Mgr_Email": "b@example.com"}]
    field_names = {
        "email": "Work_Email",
        "name": "Legal_Name",
        "title": "title",
        "team": "team",
        "manager_email": "Mgr_Email",
    }
    people, unreadable = map_people(rows, field_names)

    assert unreadable == 0
    assert people[0]["manager_email"] == "b@example.com"


@pytest.mark.parametrize(
    ("status", "message"),
    [(401, "rejected the credentials"), (403, "rejected the credentials"), (404, "HTTP 404"), (500, "HTTP 500")],
)
def test_http_failures_become_readable_errors(status, message):
    with pytest.raises(WorkdayError, match=message) as caught:
        fetch_rows(CONFIG, report_transport(status=status))
    assert "s3cret-value" not in str(caught.value)


def test_network_failures_become_readable_errors():
    def refuse(request):
        raise httpx.ConnectError("boom", request=request)

    with pytest.raises(WorkdayError, match="Could not reach Workday"):
        fetch_rows(CONFIG, httpx.MockTransport(refuse))


def test_non_json_responses_are_reported():
    transport = httpx.MockTransport(lambda request: httpx.Response(200, text="<html>login</html>"))
    with pytest.raises(WorkdayError, match="did not return JSON"):
        fetch_rows(CONFIG, transport)


def test_unconfigured_sync_lists_missing_settings(tmp_path):
    engine = make_engine(f"sqlite:///{tmp_path / 'wd.db'}")
    Base.metadata.create_all(engine)
    with make_session_factory(engine)() as session:
        with pytest.raises(WorkdayError, match="RADAR_WORKDAY_REPORT_URL") as caught:
            sync_workday(session, WorkdaySettings())
    assert caught.value.status_code == 400


def test_sync_imports_the_organization_and_links_managers(tmp_path):
    engine = make_engine(f"sqlite:///{tmp_path / 'wd.db'}")
    Base.metadata.create_all(engine)
    with make_session_factory(engine)() as session:
        result = sync_workday(session, CONFIG, report_transport())
        people = {p.email: p for p in session.scalars(select(Person))}

    assert result.fetched == len(ROWS)
    assert result.unreadable_rows == 2
    assert result.selected == 5
    assert result.report.imported == 5
    assert sorted(people) == [
        "a@example.com",
        "b@example.com",
        "c@example.com",
        "d@example.com",
        "nate.crooks@example.com",
    ]
    assert people["c@example.com"].manager_email == "a@example.com"
    assert people["nate.crooks@example.com"].title == "Director"


def test_repeating_a_sync_does_not_duplicate_people(tmp_path):
    engine = make_engine(f"sqlite:///{tmp_path / 'wd.db'}")
    Base.metadata.create_all(engine)
    with make_session_factory(engine)() as session:
        sync_workday(session, CONFIG, report_transport())
        sync_workday(session, CONFIG, report_transport())
        count = len(list(session.scalars(select(Person))))

    assert count == 5


@pytest.fixture
def client(tmp_path):
    settings = Settings(
        database_url=f"sqlite:///{tmp_path / 'api.db'}",
        identity_header="X-Auth-Email",
        admin_emails=frozenset({"ada@example.com"}),
        dev_login=False,
        workday=CONFIG,
    )
    app = create_app(settings)
    with app.state.session_factory() as session:
        run_import(
            session,
            "hris",
            b"email,name,manager_email\nada@example.com,Ada,\nmia@example.com,Mia,ada@example.com\n"
            b"bo@example.com,Bo,mia@example.com\n",
        )
    app.state.workday_transport = report_transport()
    with TestClient(app) as test_client:
        yield test_client


def test_only_admins_can_see_status_or_sync(client):
    mia = {"X-Auth-Email": "mia@example.com"}

    assert client.get("/api/workday/status", headers=mia).status_code == 403
    assert client.post("/api/workday/sync", headers=mia).status_code == 403


def test_status_reports_configuration_without_secrets(client):
    body = client.get("/api/workday/status", headers={"X-Auth-Email": "ada@example.com"}).json()

    assert body == {"configured": True, "missing": [], "root_email": "nate.crooks@example.com", "depth": "all"}
    assert "s3cret-value" not in str(body)


def test_admin_sync_imports_and_reports_counts(client):
    response = client.post("/api/workday/sync", headers={"X-Auth-Email": "ada@example.com"})
    body = response.json()

    assert response.status_code == 200
    assert (body["fetched"], body["selected"], body["imported"], body["skipped"]) == (len(ROWS), 5, 5, 0)


def test_sync_errors_surface_as_http_errors(client):
    client.app.state.workday_transport = report_transport(status=401)
    response = client.post("/api/workday/sync", headers={"X-Auth-Email": "ada@example.com"})

    assert response.status_code == 502
    assert "rejected the credentials" in response.json()["detail"]
