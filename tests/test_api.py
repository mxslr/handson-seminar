"""
Run with:
    pip install -r requirements-dev.txt
    pytest
"""

import math

import pytest
from fastapi.testclient import TestClient

from app.main import app

CANDIDATE = {
    "study_hours_per_week": 12,
    "practice_exam_score": 80,
    "labs_completed": 18,
    "experience_months": 6,
    "exam_level": "associate",
}


@pytest.fixture(scope="module")
def client():
    with TestClient(app) as c:
        yield c


def test_health(client):
    res = client.get("/health")
    assert res.status_code == 200
    assert res.json()["model_loaded"] is True


def test_model_info(client):
    info = client.get("/model-info").json()
    assert info["algorithm"] == "LogisticRegression"
    assert info["features"][-1] == "exam_level"


def test_predict(client):
    res = client.post("/predict", json=CANDIDATE)
    assert res.status_code == 200
    data = res.json()
    assert 0 <= data["pass_probability"] <= 1
    assert data["prediction"] == ("pass" if data["pass_probability"] >= 0.5 else "not_yet")
    assert {f["feature"] for f in data["factors"]} == set(CANDIDATE)


def test_factors_explain_the_probability(client):
    """Factors plus the average candidate's log odds give back the probability."""
    a = client.post("/predict", json=CANDIDATE).json()
    b = client.post("/predict", json=dict(CANDIDATE, practice_exam_score=90)).json()

    def logit(p):
        return math.log(p / (1 - p))

    impact = lambda d, f: next(x["impact"] for x in d["factors"] if x["feature"] == f)
    delta = impact(b, "practice_exam_score") - impact(a, "practice_exam_score")
    assert abs((logit(b["pass_probability"]) - logit(a["pass_probability"])) - delta) < 0.02


def test_rejects_out_of_range(client):
    res = client.post("/predict", json=dict(CANDIDATE, practice_exam_score=150))
    assert res.status_code == 422
    assert res.json()["detail"][0]["loc"] == ["body", "practice_exam_score"]


def test_rejects_unknown_level(client):
    res = client.post("/predict", json=dict(CANDIDATE, exam_level="expert"))
    assert res.status_code == 422
    assert res.json()["detail"][0]["type"] == "literal_error"
