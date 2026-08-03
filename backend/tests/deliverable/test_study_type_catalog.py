from __future__ import annotations

from pathlib import Path

import pytest

SAMPLE_ROOT = Path(r"C:\Users\nds-25217\Documents\Sample Deliverable Files")


@pytest.mark.skipif(not SAMPLE_ROOT.exists(), reason="Sample deliverable folder not available")
def test_study_type_catalog_matches_sample_detect():
    from scripts.verify_study_type_catalog import main

    assert main() == 0
