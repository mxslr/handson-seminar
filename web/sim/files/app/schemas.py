"""
The API contract.

Pydantic gives us two things from one definition:
1. Every request is validated before it reaches the model.
2. The documentation at /docs is generated from it.
"""

from typing import List, Literal

from pydantic import BaseModel, Field

ExamLevel = Literal["foundational", "associate", "professional"]


class PredictRequest(BaseModel):
    """What a client sends to the API."""

    study_hours_per_week: float = Field(
        ..., ge=0, le=40, description="Hours of study per week"
    )
    practice_exam_score: float = Field(
        ..., ge=0, le=100, description="Latest practice exam score"
    )
    labs_completed: int = Field(
        ..., ge=0, le=40, description="Hands-on labs finished"
    )
    experience_months: int = Field(
        ..., ge=0, le=60, description="Months of related work or project experience"
    )
    exam_level: ExamLevel = Field(..., description="Level of the certification exam")

    model_config = {
        "json_schema_extra": {
            "examples": [
                {
                    "study_hours_per_week": 12,
                    "practice_exam_score": 80,
                    "labs_completed": 18,
                    "experience_months": 6,
                    "exam_level": "associate",
                }
            ]
        }
    }


class Factor(BaseModel):
    feature: str
    impact: float = Field(
        ..., description="Push toward pass (positive) or fail (negative), in log odds"
    )


class PredictResponse(BaseModel):
    """What the API sends back."""

    prediction: Literal["pass", "not_yet"]
    pass_probability: float = Field(..., ge=0, le=1)
    factors: List[Factor]
    model_version: str
    processing_ms: float


class HealthResponse(BaseModel):
    status: str
    model_loaded: bool
    model_version: str


class ModelInfoResponse(BaseModel):
    algorithm: str
    version: str
    features: List[str]
    exam_levels: List[str]
    accuracy: float
    roc_auc: float
    training_rows: int
    trained_at: str
