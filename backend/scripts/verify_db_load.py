"""End-to-end: load representative sample files into the DB and report facts landed.

For each file: run the full ingest pipeline against a real session, then query
tbl_deliv_object for count/speed facts and distinct movement/vehicle_type coverage.
"""
from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from sqlalchemy import text  # noqa: E402

from app.db import get_session_factory  # noqa: E402
from app.ingest.pipeline import get_pipeline  # noqa: E402

ROOT = Path(r"C:\Users\nds-25217\Documents\Sample Deliverable Files")

SAMPLES = [
    ("TMC xlsx", r"Private\TMC\26-780108\26-780108-001 Beech St & E Raab Rd.xlsx"),
    ("TMC synchro csv", r"Private\TMC\26-780108\26-780108Synchro_AM.csv"),
    ("PRN class FHWA", r"Contracts\NYS\PennDOT\Class\Bidirectional\19284N.PRN"),
    ("PRN volume", r"Contracts\NYS\PennDOT\Volume\Two Tube\18040.PRN"),
    ("ATR vol channel", r"Contracts\NYS\Regulars\Volume\Uploaded 6 - 23\833108000000_N11.xlsx"),
    ("ATR speed", r"Private\Speed (New Template)\26-020126 & 26-020127 (Long Beach, CA)\ADT\26-020127-002_Speed_McGowen St Bet Brizendine Ave & Worsham Ave.xlsx"),
    ("Speed bins xls", r"Contracts\NYC\CoD\Speed\Brockham Cir_NO Seco Blvd-046.xls"),
    ("Class channel wide", r"Contracts\NYS\Regulars\Class\Uploaded 6-12\520041000000_E11.xlsx"),
    ("Bikes/peds xlsx", r"Contracts\NYS\Specials\Screenline\Deliverables\26-380034-001RPBPI6162026.xlsx"),
    ("NYCDOT volume (new)", r"Contracts\NYC\NYCDOT\Volume\26-360073 Queens, NY\164971 NB.xlsx"),
    ("NYCDOT bikes (new)", r"Contracts\NYC\NYCDOT\Bikes\Ready for Upload 06.29\26-360066-164847 Weekday.xlsx"),
    ("Parking OSP", r"Private\Specials\Parking\25-260223 PKG.xlsx"),
    ("Drone", r"Contracts\NYC\CoD\Drone\J.L. Long Middle School_6116 Reiger Ave - 053.xlsx"),
    ("NYCDOT TMC grid (new)", r"Contracts\NYC\NYCDOT\TMC\26-360011 Brooklyn, NY\26-360011-163559 TMC Weekday 1.xlsx"),
    ("NYCDOT Peds grid (new)", r"Contracts\NYC\NYCDOT\Peds\26-360021\26-360021-163698 Peds Weekday 1.xlsx"),
    ("Parking hourly (new)", r"Private\Specials\Parking\25-310029 Parking Study.xlsx"),
]


def main() -> None:
    pipe = get_pipeline(reload=True)
    Session = get_session_factory()
    for label, rel in SAMPLES:
        p = ROOT / rel
        if not p.exists():
            print(f"\n[{label}] MISSING {rel}")
            continue
        db = Session()
        try:
            res = pipe.run(
                db,
                filename=p.name,
                payload=p.read_bytes(),
                project_code=None,
                created_by="verify_script",
            )
            if not res.ok:
                db.rollback()
                print(f"\n[{label}] FAIL: {res.error}")
                continue
            db.commit()
            ingest_id = res.ingest_id
            row = db.execute(
                text(
                    """
                    SELECT
                      COUNT(*) AS n,
                      COUNT(o.count_value) AS n_count,
                      COUNT(o.speed) AS n_speed,
                      COUNT(DISTINCT o.movement) AS n_moves,
                      COUNT(o.vehicle_type_id) AS n_typed,
                      COUNT(DISTINCT o.vehicle_type_id) AS n_types
                    FROM tbl_deliv_object o
                    JOIN tbl_deliv_job_trans j ON j.job_txn_id = o.job_txn_id
                    WHERE j.trans_id = CAST(:tid AS uuid)
                    """
                ),
                {"tid": ingest_id},
            ).mappings().first()
            types = db.execute(
                text(
                    """
                    SELECT DISTINCT vt.type_code
                    FROM tbl_deliv_object o
                    JOIN tbl_deliv_job_trans j ON j.job_txn_id = o.job_txn_id
                    JOIN dim_vehicle_type vt ON vt.vehicle_type_id = o.vehicle_type_id
                    WHERE j.trans_id = CAST(:tid AS uuid)
                    ORDER BY vt.type_code
                    """
                ),
                {"tid": ingest_id},
            ).scalars().all()
            print(f"\n[{label}] {res.extractor_id} status={res.etl_status} facts={res.fact_count}")
            print(f"    tbl_deliv_object rows={row['n']} count_vals={row['n_count']} speed_vals={row['n_speed']} "
                  f"distinct_moves={row['n_moves']} typed={row['n_typed']} distinct_types={row['n_types']}")
            if types:
                print(f"    vehicle_types={types[:16]}")
        except Exception as exc:  # noqa: BLE001
            db.rollback()
            print(f"\n[{label}] ERROR: {type(exc).__name__}: {exc}")
        finally:
            db.close()


if __name__ == "__main__":
    main()
