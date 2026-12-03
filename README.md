# From model to API

Hands-on repository for the session **Surviving the AI Era as an IT Student**.

A small machine learning model predicts the chance of passing a certification exam.
You wrap it into an API with FastAPI, try it in the browser, and call it from a backend.

**Guided tutorial:** https://handson-seminar.vercel.app

The tutorial shows every step on screen, exactly as it looks on your laptop. Follow it there, or follow the steps below.

## What you need

- Python 3.11 or newer
- Git
- Node.js 18 or newer, only for the backend step
- A terminal: PowerShell on Windows, Terminal on macOS

## Run it

### 1. Get the project

```bash
git clone https://github.com/mxslr/handson-seminar.git
cd handson-seminar
```

### 2. Create and activate an environment

Windows (PowerShell)

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
```

macOS or Linux

```bash
python3 -m venv .venv
source .venv/bin/activate
```

`(.venv)` at the start of the line means it is on.

### 3. Install packages

```bash
pip install -r requirements.txt
```

### 4. Train the model

```bash
python train_model.py
```

This writes `model/model.joblib` and `model/metadata.json`. The repository already has a trained model, so the API runs even if you skip this step. Training again gives the same result.

### 5. Start the API

```bash
uvicorn app.main:app --reload
```

Keep this terminal open. Then open these in the browser:

| Page | What you see |
|---|---|
| http://127.0.0.1:8000/health | The server and the model are up |
| http://127.0.0.1:8000/docs | Swagger UI. Click `POST /predict`, then **Try it out**, then **Execute** |
| http://127.0.0.1:8000/demo | A demo page that calls the API on every slider change |

Try a value outside the contract, like `"practice_exam_score": 150`. The API answers `422` and the model never runs.

### 6. Call it from a backend

Open a second terminal in the project folder and start the backend:

```bash
node backend/server.js
```

Open a third terminal and call the backend.

Windows (PowerShell)

```powershell
Invoke-RestMethod -Uri http://127.0.0.1:3000/api/readiness -Method Post -ContentType "application/json" -Body '{"study_hours_per_week":12,"practice_exam_score":80,"labs_completed":18,"experience_months":6,"exam_level":"associate"}'
```

macOS or Linux

```bash
curl -X POST http://127.0.0.1:3000/api/readiness -H "Content-Type: application/json" -d '{"study_hours_per_week":12,"practice_exam_score":80,"labs_completed":18,"experience_months":6,"exam_level":"associate"}'
```

No Node.js? The same backend idea in Python, with the environment active:

```bash
python backend/call_api.py
```

## The API

| Method | Path | Returns |
|---|---|---|
| GET | `/health` | Server status and model version |
| GET | `/model-info` | Algorithm, features, accuracy, ROC AUC |
| POST | `/predict` | Prediction, probability, and the factors behind it |
| GET | `/docs` | Swagger UI |
| GET | `/redoc` | ReDoc |
| GET | `/demo` | Demo page. `/` redirects here |

### Request

```json
{
  "study_hours_per_week": 12,
  "practice_exam_score": 80,
  "labs_completed": 18,
  "experience_months": 6,
  "exam_level": "associate"
}
```

| Field | Type | Allowed |
|---|---|---|
| `study_hours_per_week` | number | 0 to 40 |
| `practice_exam_score` | number | 0 to 100 |
| `labs_completed` | integer | 0 to 40 |
| `experience_months` | integer | 0 to 60 |
| `exam_level` | text | `foundational`, `associate`, `professional` |

### Response

```json
{
  "prediction": "pass",
  "pass_probability": 0.631,
  "factors": [
    { "feature": "practice_exam_score", "impact": 1.224 },
    { "feature": "experience_months", "impact": -0.444 },
    { "feature": "study_hours_per_week", "impact": -0.273 },
    { "feature": "labs_completed", "impact": -0.102 },
    { "feature": "exam_level", "impact": -0.082 }
  ],
  "model_version": "1.0.0",
  "processing_ms": 6.77
}
```

`impact` is how much each input pushes this candidate toward pass (positive) or not yet (negative), compared with an average candidate.

## Project files

```
handson-seminar/
  train_model.py        builds the dataset, trains, saves the model
  model/                the trained model and its metadata
  data/                 the synthetic dataset used for training
  app/
    main.py             FastAPI app: endpoints, CORS, demo page
    schemas.py          the contract: what goes in, what comes out
    predictor.py        loads the model once, runs predictions
  frontend/index.html   the demo page served at /demo
  backend/
    server.js           a Node.js backend that calls the API
    call_api.py         the same idea in Python
  tests/test_api.py     API tests
  web/                  the guided tutorial website
```

The data is synthetic. It is made to look realistic for a lesson, not to predict real exam results.

## Run the tests

```bash
pip install -r requirements-dev.txt
pytest
```

## Troubleshooting

| You see | Do this |
|---|---|
| `running scripts is disabled on this system` | Run `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned` once, then activate again |
| `Python was not found` | Install Python from python.org. On Windows, tick **Add python.exe to PATH**. Open a new terminal |
| `No matching distribution found` | Your Python is older than 3.11. Check with `python --version` |
| `ModuleNotFoundError` | The environment is off, or packages are not installed. Activate it and run `pip install -r requirements.txt` |
| `uvicorn` is not recognized | Every new terminal starts with the environment off. Activate it in that terminal |
| Port 8000 is in use | Run `uvicorn app.main:app --reload --port 8010` and use port 8010 in the browser |
| `node` is not recognized | Install Node.js LTS from nodejs.org, or use `python backend/call_api.py` |
| `Could not get a prediction` | The backend is up but the API is not. Start uvicorn in another terminal |

## Keep going

Try the exercises in [CHALLENGES.md](CHALLENGES.md).

## About `web/`

The guided tutorial is a static site in `web/`, with no build step. The files in `web/sim/` come from the real project: the OpenAPI schema, the model coefficients, and the real Swagger UI, ReDoc, and demo pages. After changing the model or the API, refresh them:

```bash
python scripts/build_web.py
```

To host it on Vercel, import this repository and set **Root Directory** to `web`.
