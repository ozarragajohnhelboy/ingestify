from __future__ import annotations

from datetime import datetime
from decimal import Decimal

from app.count_data.transformers import transform_parsed_deliverable
from app.deliverable.deliverable_parse import ParsedDeliverable


def _parsed(*, fmt: str, rows: list[dict], **kwargs) -> ParsedDeliverable:
    return ParsedDeliverable(
        deliv_type_name=kwargs.get("deliv_type_name", "ATR Volume"),
        project_code=kwargs.get("project_code", "26-000001"),
        study_date=kwargs.get("study_date", datetime(2026, 5, 6, 8, 0)),
        parse_summary={
            "format": fmt,
            "rows": rows,
            **(kwargs.get("summary_extra") or {}),
        },
    )


def test_class_counts_plot_explicit_zero_skip_null() -> None:
    parsed = _parsed(
        fmt="xlsx_nyc_vehicle_class",
        rows=[
            {
                "interval": "2026-05-06T08:00:00",
                "movement": "WB",
                "class_counts": {"Autos": 0, "Taxi": None, "Commercial Vehicle": 3},
            }
        ],
    )
    observations = transform_parsed_deliverable(parsed)
    assert len(observations) == 2
    by_class = {o.class_code: o.value for o in observations}
    assert by_class["Autos"] == Decimal("0")
    assert "Taxi" not in by_class
    assert by_class["Commercial Vehicle"] == Decimal("3")


def test_counts_dict_plots_zero_volume() -> None:
    parsed = _parsed(
        fmt="xlsx_totals",
        rows=[
            {
                "interval": "2026-05-06T08:00:00",
                "counts": {"NT": 0, "ST": 4},
            }
        ],
    )
    observations = transform_parsed_deliverable(parsed)
    assert len(observations) == 2
    assert {o.movement_code: float(o.value) for o in observations} == {"NT": 0.0, "ST": 4.0}


def test_scalar_count_field_preserves_zero() -> None:
    parsed = _parsed(
        fmt="xlsx_nyc_peds_masterlist",
        deliv_type_name="Bikes and Peds",
        rows=[
            {
                "interval": "2026-05-06T07:00:00",
                "movement": "NEB",
                "count": 0,
                "metric_name": "Pedestrian Count",
                "class_code": "BT-PEDS",
            }
        ],
    )
    observations = transform_parsed_deliverable(parsed)
    assert len(observations) == 1
    assert observations[0].movement_code == "NEB"
    assert observations[0].class_code == "BT-PEDS"
    assert observations[0].metric_name == "Pedestrian Count"
    assert float(observations[0].value) == 0.0


def test_values_map_plots_zero_channel_volume() -> None:
    parsed = _parsed(
        fmt="xlsx_alg_channel_volume",
        rows=[
            {
                "interval": "2026-05-06T08:00:00",
                "channel": "1",
                "values": {"VOLUME": 0, "CLASS_2": 5},
            }
        ],
    )
    observations = transform_parsed_deliverable(parsed)
    assert len(observations) == 2
    volume = next(o for o in observations if o.movement_code == "CH_1" and o.class_code is None)
    assert float(volume.value) == 0.0


def test_speed_rows_transform() -> None:
    parsed = _parsed(
        fmt="xlsx_speed",
        deliv_type_name="ATR Speed",
        rows=[{"interval": "2026-05-06T08:00:00", "speed": 42, "movement": "EB"}],
    )
    observations = transform_parsed_deliverable(parsed)
    assert len(observations) == 1
    assert observations[0].metric_name == "Speed Observation"
    assert float(observations[0].value) == 42.0


def test_manual_template_transform() -> None:
    parsed = _parsed(
        fmt="manual_template_csv",
        deliv_type_name="ATR Volume",
        summary_extra={
            "study": {"default_metric": "Volume Count"},
            "rows": [
                {
                    "obs_timestamp": "2026-05-06T08:00:00",
                    "value": 0,
                    "movement_code": "NB",
                    "class_code": "FHWA1",
                    "fhwa_class_number": 1,
                }
            ],
        },
        rows=[],
    )
    observations = transform_parsed_deliverable(parsed)
    assert len(observations) == 1
    assert float(observations[0].value) == 0.0
    assert observations[0].fhwa_class_number == 1


def test_unknown_format_uses_parse_rows_transformer() -> None:
    parsed = _parsed(
        fmt="custom_unknown_format",
        rows=[{"interval": "2026-05-06T08:00:00", "counts": {"NT": 0}}],
    )
    observations = transform_parsed_deliverable(parsed)
    assert len(observations) == 1
    assert float(observations[0].value) == 0.0

    parsed = _parsed(
        fmt="traffix_lisp",
        deliv_type_name="Traffix",
        study_date=None,
        summary_extra={"period": "AM"},
        rows=[{"period": "AM", "counts": {"NT": 1}}],
    )
    observations = transform_parsed_deliverable(parsed)
    assert len(observations) == 1
    assert observations[0].obs_timestamp.hour == 8


def test_skips_rows_without_timestamp_or_invalid_values() -> None:
    parsed = _parsed(fmt="xlsx_totals", rows=[{"counts": {"NT": 1}}])
    assert transform_parsed_deliverable(parsed) == []

    manual = _parsed(
        fmt="manual_template_csv",
        summary_extra={
            "rows": [
                "bad",
                {"obs_timestamp": "not-a-timestamp", "value": 1},
                {
                    "obs_timestamp": "2026-05-06T08:00:00",
                    "value": "bad",
                    "fhwa_class_number": "bad",
                },
            ]
        },
        rows=[],
    )
    assert transform_parsed_deliverable(manual) == []


def test_class_counts_and_channel_maps_set_dimensions() -> None:
    class_obs = transform_parsed_deliverable(
        _parsed(
            fmt="xlsx_class",
            rows=[
                {
                    "interval": "2026-05-06T08:00:00",
                    "movement": "NB",
                    "class_counts": {"FHWA2": 4},
                }
            ],
        )
    )
    assert class_obs[0].fhwa_class_number == 2

    channel_obs = transform_parsed_deliverable(
        _parsed(
            fmt="xlsx_alg_channel_class",
            rows=[
                {
                    "interval": "2026-05-06T08:00:00",
                    "channel": "3",
                    "values": {"CLASS_5": 2, "OTHER": 1},
                }
            ],
        )
    )
    by_class = {o.class_code: o for o in channel_obs if o.class_code}
    assert by_class["CLASS_5"].movement_code == "CH_3"
    assert by_class["CLASS_5"].fhwa_class_number == 5
    assert any(o.movement_code == "OTHER" for o in channel_obs)


def test_expand_counts_skips_blank_and_invalid_numeric_fields() -> None:
    parsed = _parsed(
        fmt="xlsx_totals",
        rows=[
            {"interval": "   ", "counts": {"NT": 1}},
            {"interval": "2026-05-06T08:00:00", "counts": {"NT": None, "ST": ""}},
            {
                "interval": "2026-05-06T08:00:00",
                "values": {"VOLUME": None, "CLASS_2": 2},
                "channel": "2",
            },
            {"interval": "2026-05-06T09:00:00", "value": 7, "movement_code": "et"},
            {"period": "XX", "counts": {"NT": 1}},
        ],
    )
    observations = transform_parsed_deliverable(parsed)
    assert {(o.movement_code, float(o.value)) for o in observations} == {
        ("CH_2", 2.0),
        ("ET", 7.0),
    }


def test_manual_and_speed_rows_skip_invalid_entries() -> None:
    manual = _parsed(
        fmt="manual_template_csv",
        summary_extra={
            "rows": [
                "skip-me",
                {
                    "obs_timestamp": "2026-05-06T08:00:00",
                    "value": 3,
                    "fhwa_class_number": "x",
                    "movement_code": "NB",
                },
            ]
        },
        rows=[],
    )
    manual_obs = transform_parsed_deliverable(manual)
    assert len(manual_obs) == 1
    assert manual_obs[0].fhwa_class_number is None

    speed = _parsed(
        fmt="xlsx_speed",
        rows=["skip-me", {"interval": "2026-05-06T08:00:00"}, {"speed": 12}],
    )
    assert transform_parsed_deliverable(speed) == []


def test_summary_defaults_apply_worksheet_and_source_file() -> None:
    observations = transform_parsed_deliverable(
        _parsed(
            fmt="xlsx_totals",
            summary_extra={"sheet": "Totals", "filename": "book.xlsx"},
            rows=[
                {
                    "interval": datetime(2026, 5, 6, 8, 0),
                    "sheet": "Day1",
                    "counts": {"NT": 1},
                }
            ],
        )
    )
    assert observations[0].worksheet == "Day1"
    assert observations[0].source_file == "book.xlsx"
