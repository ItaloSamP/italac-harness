# ML Model Serving in FastAPI

## Safe artifact loading & `ModelBundle`

Never unpickle untrusted files. Prefer `skops.io` (`get_untrusted_types` check before `load`), or verify a pinned SHA-256 checksum before calling `joblib.load`. Pin `n_jobs=1` on loaded estimators so concurrent worker threads do not oversubscribe CPU cores.

```python
# app/services/model.py
from dataclasses import dataclass
import hashlib
import json
from pathlib import Path
from typing import Any
import joblib
import pandas as pd
import skops.io as sio

@dataclass(frozen=True, slots=True)
class ModelBundle:
    pipeline: Any
    model_version: str
    training_data_hash: str
    feature_names: tuple[str, ...]
    thresholds: dict[str, float]

def _verify_sha256(path: Path, expected_hex: str) -> None:
    if hashlib.sha256(path.read_bytes()).hexdigest() != expected_hex.lower():
        raise RuntimeError(f"Artifact checksum mismatch for {path.name}")

def load_model(artifact_dir: str, expected_sha256: str) -> ModelBundle:
    base = Path(artifact_dir)
    skops_path, joblib_path = base / "pipeline.skops", base / "pipeline.joblib"
    if skops_path.exists():
        _verify_sha256(skops_path, expected_sha256)
        untrusted = sio.get_untrusted_types(file=skops_path)
        if untrusted:
            raise RuntimeError(f"Refusing untrusted skops types: {untrusted}")
        pipeline = sio.load(skops_path, trusted=True)
    else:
        _verify_sha256(joblib_path, expected_sha256)  # mandatory before joblib.load
        pipeline = joblib.load(joblib_path)

    if hasattr(pipeline, "set_params"):
        try:
            pipeline.set_params(n_jobs=1)
        except ValueError:
            pass

    meta = json.loads((base / "metadata.json").read_text(encoding="utf-8"))
    bundle = ModelBundle(
        pipeline=pipeline,
        model_version=str(meta["model_version"]),
        training_data_hash=str(meta["training_data_hash"]),
        feature_names=tuple(meta["feature_names"]),
        thresholds={k: float(v) for k, v in meta["thresholds"].items()},
    )
    sample = pd.DataFrame([{c: 1 for c in bundle.feature_names}], columns=list(bundle.feature_names))
    if float(pipeline.predict_proba(sample)[0, 1]) != float(pipeline.predict_proba(sample)[0, 1]):
        raise RuntimeError("Non-deterministic pipeline detected at startup")
    return bundle
```

Load `ModelBundle` once inside `lifespan` on `app.state.model`; fail `GET /ready` until `getattr(app.state, "model", None) is not None`.

## Input contract parity with training

Enforce `extra="forbid"` and domain bounds on request models, never silently `fillna`, and build the `DataFrame` with `columns=list(bundle.feature_names)` so column order matches training regardless of JSON field order.

```python
# app/services/scoring.py
import pandas as pd
from app.schemas.scoring import ScoreRequest, ScoreResponse
from app.services.model import ModelBundle

def predict_batch(bundle: ModelBundle, items: list[ScoreRequest]) -> list[ScoreResponse]:
    rows = [item.model_dump() for item in items]
    if set(rows[0]) != set(bundle.feature_names):
        raise ValueError("Request schema drifted from bundle.feature_names")
    df = pd.DataFrame(rows, columns=list(bundle.feature_names))
    probs = bundle.pipeline.predict_proba(df)[:, 1]
    cutoff = bundle.thresholds["approve"]
    return [
        ScoreResponse(
            score=round(float(p), 6),
            decision="approve" if float(p) >= cutoff else "review",
            model_version=bundle.model_version,
        )
        for p in probs
    ]
```

## `GET /model/version` & sync `def` vs `run_in_threadpool`

- **Pure CPU inference (`pandas`, `scikit-learn`, `lightgbm`, `xgboost`)**: use plain `def` so FastAPI runs it on AnyIO's worker threadpool without blocking the event loop.
- **Async I/O + CPU inference**: inside `async def` (e.g., after awaiting an async feature store), wrap inference in `await run_in_threadpool(predict_batch, model, items)`.

```python
# app/api/routers/scoring.py
from fastapi import APIRouter
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel, ConfigDict, Field
from app.api.deps import ModelDep, PrincipalDep
from app.schemas.scoring import ScoreRequest, ScoreResponse
from app.services.scoring import predict_batch

router = APIRouter(tags=["scoring"])

class ModelVersionResponse(BaseModel):
    model_version: str
    training_data_hash: str
    feature_names: list[str]
    thresholds: dict[str, float]

class BatchScoreRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    items: list[ScoreRequest] = Field(min_length=1, max_length=500)

@router.get("/model/version", response_model=ModelVersionResponse)
def model_version(model: ModelDep, _: PrincipalDep) -> ModelVersionResponse:
    return ModelVersionResponse(
        model_version=model.model_version, training_data_hash=model.training_data_hash,
        feature_names=list(model.feature_names), thresholds=model.thresholds,
    )

@router.post("/score", response_model=ScoreResponse)
def score_one(body: ScoreRequest, model: ModelDep, _: PrincipalDep) -> ScoreResponse:
    return predict_batch(model, [body])[0]

@router.post("/score/batch", response_model=list[ScoreResponse])
async def score_many(body: BatchScoreRequest, model: ModelDep, _: PrincipalDep) -> list[ScoreResponse]:
    return await run_in_threadpool(predict_batch, model, body.items)
```

## Micro-batching & determinism guidelines

- **Vectorise batches**: bound batch payloads (`Field(min_length=1, max_length=500)`) and run a single `predict_proba(df)` call instead of row-by-row Python loops.
- **Size workers deliberately**: pair `n_jobs=1` inside the estimator with 1 Uvicorn worker per vCPU in containers and bounded AnyIO threadpool tokens so concurrent batches cannot OOM.
- **Determinism test**: assert in `pytest` that two calls to `POST /score` with identical synthetic input produce identical scores and decisions.
