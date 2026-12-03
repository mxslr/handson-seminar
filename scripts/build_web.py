"""
Refresh the files the tutorial website uses to imitate the real app.

Run after changing the model, the API, or the demo page:
    python scripts/build_web.py

Everything the website shows comes from the real project:
    web/sim/model.json     coefficients of model/model.joblib
    web/sim/openapi.json   the real OpenAPI schema
    web/sim/docs.html      the real Swagger UI page
    web/sim/redoc.html     the real ReDoc page
    web/sim/demo.html      frontend/index.html
    web/sim/files/         source files shown in the VS Code view
"""

import json
import shutil
import sys
from pathlib import Path

import joblib
from fastapi.testclient import TestClient

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from app.main import app  # noqa: E402

SIM = ROOT / "web" / "sim"
BASE = "http://127.0.0.1:8000"
SKIP_DIRS = {".git", ".venv", "venv", "__pycache__", ".pytest_cache", "node_modules", ".vercel", ".claude"}
BINARY = {".joblib", ".png", ".jpg", ".ico", ".pdf"}


def export_model(client: TestClient) -> None:
    bundle = joblib.load(ROOT / "model" / "model.joblib")
    model = bundle["model"]
    prep = model.named_steps["prep"]
    scaler = prep.named_transformers_["num"]
    clf = model.named_steps["clf"]

    data = {
        "numeric": bundle["numeric"],
        "levels": bundle["levels"],
        "features": bundle["features"],
        "mean": scaler.mean_.tolist(),
        "scale": scaler.scale_.tolist(),
        "coef": clf.coef_[0].tolist(),
        "intercept": float(clf.intercept_[0]),
        "baseline": bundle["baseline"],
        "column_features": bundle["column_features"],
        "version": bundle["version"],
        "health": client.get("/health").json(),
        "info": client.get("/model-info").json(),
    }
    (SIM / "model.json").write_text(json.dumps(data, indent=2), encoding="utf-8")


def export_docs(client: TestClient) -> None:
    (SIM / "openapi.json").write_text(json.dumps(client.get("/openapi.json").json()), encoding="utf-8")

    html = client.get("/docs").text
    html = html.replace("<body>", '<body>\n    <script src="sim-api.js"></script>', 1)
    html = html.replace(
        "url: '/openapi.json',",
        "url: '/openapi.json',\n        requestInterceptor: (req) => window.simRequest(req),",
        1,
    )
    assert "simRequest" in html and "sim-api.js" in html, "FastAPI docs template changed"
    (SIM / "docs.html").write_text(html, encoding="utf-8")

    redoc = client.get("/redoc").text
    redoc = redoc.replace("<body>", '<body>\n    <script src="sim-api.js"></script>', 1)
    assert "sim-api.js" in redoc, "FastAPI redoc template changed"
    (SIM / "redoc.html").write_text(redoc, encoding="utf-8")


def export_demo() -> None:
    html = (ROOT / "frontend" / "index.html").read_text(encoding="utf-8")
    html = html.replace("const API = location.origin;", f'const API = "{BASE}";', 1)
    html = html.replace("</title>", '</title>\n<script src="sim-api.js"></script>', 1)
    assert BASE in html, "frontend/index.html no longer has the API line"
    (SIM / "demo.html").write_text(html, encoding="utf-8")


def export_files() -> None:
    """Copy the repo's text files and record the tree for the VS Code view."""
    target = SIM / "files"
    if target.exists():
        shutil.rmtree(target)

    def walk(folder: Path) -> list:
        entries = []
        children = sorted(folder.iterdir(), key=lambda p: (p.is_file(), p.name.lower()))
        for path in children:
            rel = path.relative_to(ROOT).as_posix()
            if path.is_dir():
                if path.name in SKIP_DIRS or rel in ("web/sim/files",):
                    continue
                entries.append({"name": path.name, "path": rel, "children": walk(path)})
                continue
            binary = path.suffix in BINARY
            entries.append({"name": path.name, "path": rel, "binary": binary, "size": path.stat().st_size})
            if not binary and not rel.startswith("web/"):
                out = target / rel
                out.parent.mkdir(parents=True, exist_ok=True)
                shutil.copyfile(path, out)
        return entries

    tree = walk(ROOT)
    tree.insert(0, {"name": ".venv", "path": ".venv", "children": [], "ignored": True})
    (SIM / "tree.json").write_text(json.dumps(tree), encoding="utf-8")


def main() -> None:
    SIM.mkdir(parents=True, exist_ok=True)
    with TestClient(app) as client:
        export_model(client)
        export_docs(client)
    export_demo()
    export_files()
    print("web/sim refreshed")


if __name__ == "__main__":
    main()
