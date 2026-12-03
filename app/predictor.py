"""
A thin layer between the model and the API.

main.py only deals with HTTP. This file only deals with the model.
Swap the model later and this is the only file that changes.
"""

from pathlib import Path
from typing import Dict, List

import joblib
import numpy as np
import pandas as pd

MODEL_PATH = Path(__file__).parent.parent / "model" / "model.joblib"
THRESHOLD = 0.5


class Predictor:
    """Loads the model once, then serves many predictions."""

    def __init__(self, model_path: Path = MODEL_PATH) -> None:
        if not model_path.exists():
            raise FileNotFoundError(
                f"Model not found at {model_path}. Run: python train_model.py"
            )

        bundle = joblib.load(model_path)
        self.model = bundle["model"]
        self.features: List[str] = bundle["features"]
        self.levels: List[str] = bundle["levels"]
        self.column_features: List[str] = bundle["column_features"]
        self.baseline = np.array(bundle["baseline"])
        self.version: str = bundle["version"]
        self.metrics: Dict[str, float] = bundle["metrics"]
        self.training_rows: int = bundle["training_rows"]
        self.trained_at: str = bundle["trained_at"]

    def predict(self, data: Dict) -> Dict:
        # Same column names as training. The pipeline handles scaling and
        # encoding, so the raw values go in exactly as the client sent them.
        X = pd.DataFrame([[data[f] for f in self.features]], columns=self.features)
        probability = float(self.model.predict_proba(X)[0, 1])

        return {
            "prediction": "pass" if probability >= THRESHOLD else "not_yet",
            "pass_probability": round(probability, 3),
            "factors": self.factors(X),
            "model_version": self.version,
        }

    def factors(self, X: pd.DataFrame) -> List[Dict]:
        """How much each input pushes this candidate away from the average one."""
        prep = self.model.named_steps["prep"]
        clf = self.model.named_steps["clf"]
        row = prep.transform(X)[0]
        contributions = clf.coef_[0] * (row - self.baseline)

        impact = {feature: 0.0 for feature in self.features}
        for feature, value in zip(self.column_features, contributions):
            impact[feature] += float(value)

        ordered = sorted(impact.items(), key=lambda item: abs(item[1]), reverse=True)
        return [{"feature": f, "impact": round(v, 3)} for f, v in ordered]

    def info(self) -> Dict:
        return {
            "algorithm": type(self.model.named_steps["clf"]).__name__,
            "version": self.version,
            "features": self.features,
            "exam_levels": self.levels,
            "accuracy": self.metrics["accuracy"],
            "roc_auc": self.metrics["roc_auc"],
            "training_rows": self.training_rows,
            "trained_at": self.trained_at,
        }
