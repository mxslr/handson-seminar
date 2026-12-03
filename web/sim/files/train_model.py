"""
Train the certification exam model.

Run it once:
    python train_model.py

It creates:
    data/exam_candidates.csv   the dataset
    model/model.joblib         the trained pipeline the API loads
    model/metadata.json        features, version, and metrics

The data is synthetic and generated with a fixed seed, so every laptop
gets exactly the same model. It is a teaching example, not a real
prediction of anyone's exam result.
"""

import json
import time
from pathlib import Path

import joblib
import numpy as np
import pandas as pd
from sklearn.compose import ColumnTransformer
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import accuracy_score, roc_auc_score
from sklearn.model_selection import train_test_split
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import OneHotEncoder, StandardScaler

ROOT = Path(__file__).parent
MODEL_DIR = ROOT / "model"
DATA_DIR = ROOT / "data"
VERSION = "1.0.0"
SEED = 42

NUMERIC = [
    "study_hours_per_week",
    "practice_exam_score",
    "labs_completed",
    "experience_months",
]
CATEGORICAL = ["exam_level"]
LEVELS = ["foundational", "associate", "professional"]
FEATURES = NUMERIC + CATEGORICAL
TARGET = "passed"


def make_dataset(n: int = 4000) -> pd.DataFrame:
    """Generate exam candidates and whether they passed."""
    rng = np.random.default_rng(SEED)

    study = np.round(rng.uniform(0, 40, size=n), 1)
    practice = np.clip(np.round(rng.normal(40 + 1.2 * study, 13)), 0, 100)
    labs = rng.integers(0, 41, size=n)
    experience = rng.integers(0, 61, size=n)
    level = rng.choice(LEVELS, size=n, p=[0.4, 0.4, 0.2])

    level_effect = np.select(
        [level == "foundational", level == "associate"], [1.0, 0.0], default=-1.3
    )
    logit = (
        -7.2
        + 0.075 * practice
        + 0.055 * labs
        + 0.04 * study
        + 0.02 * experience
        + level_effect
    )
    passed = rng.random(n) < 1 / (1 + np.exp(-logit))

    return pd.DataFrame(
        {
            "study_hours_per_week": study,
            "practice_exam_score": practice,
            "labs_completed": labs,
            "experience_months": experience,
            "exam_level": level,
            "passed": passed.astype(int),
        }
    )


def build_pipeline() -> Pipeline:
    """Preprocessing and model live in one object, so they always travel together."""
    preprocess = ColumnTransformer(
        [
            ("num", StandardScaler(), NUMERIC),
            ("cat", OneHotEncoder(categories=[LEVELS], sparse_output=False), CATEGORICAL),
        ]
    )
    return Pipeline([("prep", preprocess), ("clf", LogisticRegression(max_iter=1000))])


def main() -> None:
    MODEL_DIR.mkdir(exist_ok=True)
    DATA_DIR.mkdir(exist_ok=True)

    print("1. Preparing the dataset")
    df = make_dataset()
    df.to_csv(DATA_DIR / "exam_candidates.csv", index=False)
    print(f"   {len(df)} rows, {len(FEATURES)} features -> data/exam_candidates.csv")
    print(f"   pass rate {df[TARGET].mean():.0%}")

    X = df[FEATURES]
    y = df[TARGET]
    X_train, X_test, y_train, y_test = train_test_split(
        X, y, test_size=0.2, random_state=SEED, stratify=y
    )

    print("2. Training LogisticRegression")
    model = build_pipeline()
    model.fit(X_train, y_train)

    print("3. Evaluating on the test set")
    proba = model.predict_proba(X_test)[:, 1]
    accuracy = float(accuracy_score(y_test, proba >= 0.5))
    roc_auc = float(roc_auc_score(y_test, proba))
    print(f"   accuracy {accuracy:.3f}")
    print(f"   ROC AUC  {roc_auc:.3f}")

    # The average transformed row is the "average candidate". Each factor in
    # the API response says how far an input pushes away from that average.
    prep = model.named_steps["prep"]
    baseline = np.round(prep.transform(X_train).mean(axis=0), 6) + 0.0
    column_features = [
        next(f for f in FEATURES if name.split("__", 1)[1].startswith(f))
        for name in prep.get_feature_names_out()
    ]

    bundle = {
        "model": model,
        "features": FEATURES,
        "numeric": NUMERIC,
        "levels": LEVELS,
        "column_features": column_features,
        "baseline": baseline.tolist(),
        "version": VERSION,
        "metrics": {"accuracy": round(accuracy, 4), "roc_auc": round(roc_auc, 4)},
        "training_rows": len(X_train),
        "trained_at": time.strftime("%Y-%m-%d"),
    }
    joblib.dump(bundle, MODEL_DIR / "model.joblib")

    metadata = {key: value for key, value in bundle.items() if key != "model"}
    metadata["algorithm"] = "LogisticRegression"
    (MODEL_DIR / "metadata.json").write_text(json.dumps(metadata, indent=2), encoding="utf-8")

    print("4. Saved")
    print("   model/model.joblib")
    print("   model/metadata.json")


if __name__ == "__main__":
    main()
