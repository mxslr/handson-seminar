"""
The same backend idea, in Python.

Run it while the API is running:
    python backend/call_api.py

Django, Flask, Laravel, or Express all follow the same pattern:
send a POST with JSON, read the JSON that comes back.
"""

from datetime import date, timedelta

import requests

MODEL_API = "http://127.0.0.1:8000"

candidate = {
    "study_hours_per_week": 12,
    "practice_exam_score": 80,
    "labs_completed": 18,
    "experience_months": 6,
    "exam_level": "associate",
}


def predict(data: dict) -> dict:
    res = requests.post(f"{MODEL_API}/predict", json=data, timeout=5)
    res.raise_for_status()
    return res.json()


if __name__ == "__main__":
    result = predict(candidate)
    p = result["pass_probability"]

    # Business rules belong to the backend.
    if p >= 0.75:
        readiness, days = "Ready to book", 7
    elif p >= 0.5:
        readiness, days = "Almost there", 21
    else:
        readiness, days = "Needs more prep", 42

    print("Input    :", candidate)
    print("Chance   :", f"{p:.0%} chance of passing")
    print("Readiness:", readiness)
    print("Exam date:", date.today() + timedelta(days=days))
    print("Time     :", result["processing_ms"], "ms")

    print("\nSending an invalid request (practice_exam_score = 150)")
    res = requests.post(
        f"{MODEL_API}/predict", json=dict(candidate, practice_exam_score=150), timeout=5
    )
    print("Status   :", res.status_code)
    print("Message  :", res.json()["detail"][0]["msg"])
