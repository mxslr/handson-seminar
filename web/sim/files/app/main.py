"""
FastAPI turns the model into an API that anything can call over HTTP.

Run:
    uvicorn app.main:app --reload

Then open:
    http://127.0.0.1:8000/docs   interactive documentation
    http://127.0.0.1:8000/demo   demo page
"""

import time
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import RedirectResponse
from fastapi.staticfiles import StaticFiles

from app.predictor import Predictor
from app.schemas import (
    HealthResponse,
    ModelInfoResponse,
    PredictRequest,
    PredictResponse,
)

state = {"predictor": None}


# 1. Lifespan
# The model loads once when the server starts, not on every request.
@asynccontextmanager
async def lifespan(app: FastAPI):
    state["predictor"] = Predictor()
    print(f"Model ready. Version {state['predictor'].version}")
    yield
    state["predictor"] = None
    print("Server stopped")


app = FastAPI(
    title="Certification Exam Predictor",
    description="A scikit-learn model wrapped as an API with FastAPI.",
    version="1.0.0",
    lifespan=lifespan,
)


# 2. CORS
# Lets a web page on another address call this API from the browser.
# In production, replace "*" with your frontend's address.
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


def get_predictor() -> Predictor:
    predictor = state["predictor"]
    if predictor is None:
        raise HTTPException(status_code=503, detail="Model is not ready")
    return predictor


# 3. Endpoints
@app.get("/", include_in_schema=False)
def root():
    return RedirectResponse(url="/demo")


@app.get("/health", response_model=HealthResponse, tags=["Status"])
def health():
    """Is the server up and the model loaded?"""
    predictor = state["predictor"]
    return {
        "status": "ok",
        "model_loaded": predictor is not None,
        "model_version": predictor.version if predictor else "-",
    }


@app.get("/model-info", response_model=ModelInfoResponse, tags=["Status"])
def model_info():
    """Which model is running, and how good it is."""
    return get_predictor().info()


@app.post("/predict", response_model=PredictResponse, tags=["Prediction"])
def predict(payload: PredictRequest):
    """Receive JSON, validate it, call the model, return JSON."""
    start = time.perf_counter()
    result = get_predictor().predict(payload.model_dump())
    result["processing_ms"] = round((time.perf_counter() - start) * 1000, 2)
    return result


# 4. Demo page
# Served by the same server, so the whole demo needs one terminal.
FRONTEND_DIR = Path(__file__).parent.parent / "frontend"
if FRONTEND_DIR.exists():
    app.mount("/demo", StaticFiles(directory=FRONTEND_DIR, html=True), name="demo")
