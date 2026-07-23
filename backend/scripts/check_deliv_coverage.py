"""List deliverable config coverage for debugging."""
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.ingest.coverage import coverage_report

print(json.dumps(coverage_report(), indent=2))
