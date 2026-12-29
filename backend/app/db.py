"""SQLite persistence layer for patient risk assessments."""

from __future__ import annotations

import json
import sqlite3
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

DB_PATH = Path(__file__).resolve().parent.parent / "data" / "assessments.db"


def _connect(db_path: Path = DB_PATH) -> sqlite3.Connection:
    db_path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(db_path))
    conn.row_factory = sqlite3.Row
    return conn


def init_db(db_path: Path = DB_PATH) -> None:
    with _connect(db_path) as conn:
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS assessments (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                created_at TEXT NOT NULL,
                patient_label TEXT NOT NULL,
                disease_id TEXT NOT NULL,
                disease_name TEXT NOT NULL,
                model_name TEXT NOT NULL,
                probability REAL NOT NULL,
                probability_pct REAL NOT NULL,
                risk_tier TEXT NOT NULL,
                risk_color TEXT NOT NULL,
                notes TEXT NOT NULL DEFAULT '',
                features_json TEXT NOT NULL,
                result_json TEXT NOT NULL
            )
            """
        )
        conn.execute("CREATE INDEX IF NOT EXISTS idx_assessments_created ON assessments(created_at DESC)")
        conn.execute("CREATE INDEX IF NOT EXISTS idx_assessments_disease ON assessments(disease_id)")
        conn.commit()


def save_assessment(
    record: dict[str, Any],
    notes: str = "",
    db_path: Path = DB_PATH,
) -> tuple[int, str]:
    created_at = datetime.now(timezone.utc).isoformat()
    with _connect(db_path) as conn:
        cur = conn.execute(
            """
            INSERT INTO assessments (
                created_at, patient_label, disease_id, disease_name, model_name,
                probability, probability_pct, risk_tier, risk_color, notes,
                features_json, result_json
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                created_at,
                record["patient_label"],
                record["disease_id"],
                record["disease_name"],
                record["model_name"],
                record["probability"],
                record["probability_pct"],
                record["risk_tier"],
                record["risk_color"],
                notes,
                json.dumps(record["features"]),
                json.dumps(record),
            ),
        )
        conn.commit()
        return int(cur.lastrowid), created_at


def list_assessments(
    disease_id: str | None = None,
    risk_tier: str | None = None,
    search: str | None = None,
    limit: int = 100,
    db_path: Path = DB_PATH,
) -> dict[str, Any]:
    clauses: list[str] = []
    params: list[Any] = []

    if disease_id and disease_id != "all":
        clauses.append("disease_id = ?")
        params.append(disease_id)
    if risk_tier and risk_tier != "all":
        clauses.append("risk_tier = ?")
        params.append(risk_tier)
    if search and search.strip():
        like = f"%{search.strip()}%"
        clauses.append("(patient_label LIKE ? OR notes LIKE ? OR disease_name LIKE ?)")
        params.extend([like, like, like])

    where_sql = f"WHERE {' AND '.join(clauses)}" if clauses else ""

    with _connect(db_path) as conn:
        rows = conn.execute(
            f"""
            SELECT id, created_at, patient_label, disease_id, disease_name, model_name,
                   probability, probability_pct, risk_tier, risk_color, notes, features_json
            FROM assessments
            {where_sql}
            ORDER BY id DESC
            LIMIT ?
            """,
            (*params, limit),
        ).fetchall()

        total_row = conn.execute("SELECT COUNT(*) AS cnt FROM assessments").fetchone()
        tier_rows = conn.execute(
            "SELECT risk_tier, COUNT(*) AS cnt FROM assessments GROUP BY risk_tier"
        ).fetchall()
        disease_rows = conn.execute(
            "SELECT disease_id, COUNT(*) AS cnt FROM assessments GROUP BY disease_id"
        ).fetchall()

    items = [
        {
            "id": row["id"],
            "created_at": row["created_at"],
            "patient_label": row["patient_label"],
            "disease_id": row["disease_id"],
            "disease_name": row["disease_name"],
            "model_name": row["model_name"],
            "probability": row["probability"],
            "probability_pct": row["probability_pct"],
            "risk_tier": row["risk_tier"],
            "risk_color": row["risk_color"],
            "notes": row["notes"],
            "features": json.loads(row["features_json"]),
        }
        for row in rows
    ]

    tier_counts = {"Low": 0, "Moderate": 0, "High": 0, "Critical": 0}
    for row in tier_rows:
        if row["risk_tier"] in tier_counts:
            tier_counts[row["risk_tier"]] = int(row["cnt"])

    disease_counts = {"heart_disease": 0, "diabetes": 0, "ckd": 0}
    for row in disease_rows:
        if row["disease_id"] in disease_counts:
            disease_counts[row["disease_id"]] = int(row["cnt"])

    return {
        "total": int(total_row["cnt"]),
        "filtered_count": len(items),
        "tier_counts": tier_counts,
        "disease_counts": disease_counts,
        "items": items,
    }


def get_assessment(assessment_id: int, db_path: Path = DB_PATH) -> dict[str, Any] | None:
    with _connect(db_path) as conn:
        row = conn.execute(
            "SELECT id, created_at, notes, result_json FROM assessments WHERE id = ?",
            (assessment_id,),
        ).fetchone()
    if not row:
        return None
    data = json.loads(row["result_json"])
    data["assessment_id"] = row["id"]
    data["created_at"] = row["created_at"]
    data["notes"] = row["notes"]
    return data


def delete_assessment(assessment_id: int, db_path: Path = DB_PATH) -> bool:
    with _connect(db_path) as conn:
        cur = conn.execute("DELETE FROM assessments WHERE id = ?", (assessment_id,))
        conn.commit()
        return cur.rowcount > 0


def clear_assessments(db_path: Path = DB_PATH) -> int:
    with _connect(db_path) as conn:
        cur = conn.execute("DELETE FROM assessments")
        conn.commit()
        return int(cur.rowcount)
