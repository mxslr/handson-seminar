# Challenges

Small exercises to do after the session. Each one changes a real part of the project.
Run `pytest` after each one to make sure nothing else broke.

## 1. Tighten the contract

**Level:** easy

Nobody studies 40 hours a week next to college. Limit `study_hours_per_week` to 30.

- Where: `app/schemas.py`
- Done when: sending `35` in `/docs` returns `422`, and the tests pass

## 2. Ask for a key

**Level:** easy

Only clients with a key may call `/predict`. Read a header named `X-API-Key` and answer `401` when it is missing or wrong.

- Where: `app/main.py`
- Hint: `from fastapi import Header`, or `APIKeyHeader` from `fastapi.security`
- Done when: `/predict` without the header returns `401`, and with the right key returns a prediction
- Then: update `backend/server.js` so it sends the key

## 3. Predict many at once

**Level:** medium

A campus wants to check 200 students in one request. Add `POST /predict-batch` that takes a list of candidates and returns a list of results.

- Where: `app/schemas.py` and `app/main.py`
- Hint: the request body can be `List[PredictRequest]`. Limit it to 500 items
- Done when: a list of three candidates returns three results in the same order
- Bonus: add a test for it in `tests/test_api.py`

## 4. Remember every prediction

**Level:** medium

Save each request and its result to `predictions.csv` with a timestamp. Add `GET /history` that returns the last 20.

- Where: `app/main.py`
- Done when: after five predictions, `/history` shows five rows
- Think about it: what happens when two requests write at the same time?

## 5. Add a feature to the model

**Level:** hard

Add `sleep_hours_per_night` (4 to 10) as a new input.

- Where: `train_model.py` (dataset and `NUMERIC`), `app/schemas.py`, `frontend/index.html`
- Steps: generate the new column, give it a small effect in the logit, train again, update the contract and the demo page
- Done when: `/model-info` lists the new feature and `/demo` has a slider for it

## 6. Bring your own model

**Level:** hard

Swap the exam model for one you trained yourself, on any tabular dataset you like.

- Save it with `joblib.dump` as a scikit-learn `Pipeline`, so the API gets raw values
- Update `app/schemas.py` to your inputs and outputs
- Update `app/predictor.py` if your model returns something other than a probability
- Done when: `/docs` shows your fields and `/predict` returns your model's answer

Notice how little of `app/main.py` changes. The API does not care which model sits behind it.

## 7. Ship it

**Level:** hard

Put the API in a container so it runs the same on any machine.

- Write a `Dockerfile` that installs `requirements.txt` and runs `uvicorn app.main:app --host 0.0.0.0 --port 8000`
- Build and run it with `docker build` and `docker run -p 8000:8000`
- Done when: http://127.0.0.1:8000/docs works from the container
- Bonus: deploy the container to a free host and share the link
