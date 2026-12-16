from datetime import datetime, timedelta, timezone
from unittest.mock import patch

import pytest
from fastapi import HTTPException
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.api.endpoints import update_water_body_selection
from app.db.database import Base
from app.data.providers.lake_catalog import (
    LakeCatalogProvider,
    _geometry_area_ha,
    train_index_forecast,
)
from app.models.models import Farm, WaterBodySelection
from app.schemas.schemas import WaterBodyActivationSchema


def _observations(count: int = 24):
    start = datetime(2024, 1, 1, tzinfo=timezone.utc)
    return [
        {
            "datetime": (start + timedelta(days=30 * index)).isoformat(),
            "ndci": {"value": 0.1 + 0.001 * index},
            "ndwi": {"value": 0.2 + 0.002 * index},
            "mndwi": {"value": 0.3 + 0.001 * index},
        }
        for index in range(count)
    ]


def test_index_forecast_reports_modelled_uncertainty_and_held_out_metrics():
    forecast = train_index_forecast(_observations())

    assert forecast is not None
    assert forecast["source_type"] == "MODELLED"
    assert forecast["metric"] == "NDCI"
    assert forecast["validation"]["sample_count"] >= 4
    assert forecast["validation"]["training_observation_count"] == 24
    lower, upper = forecast["prediction_interval_90"]
    assert lower <= forecast["predicted_value"] <= upper


def test_index_forecast_requires_historical_observations():
    assert train_index_forecast(_observations(8)) is None


def test_candidate_without_boundary_cannot_be_eligible():
    provider = LakeCatalogProvider()
    candidate = {
        "candidate_id": "way:123",
        "name": "Unmapped lake",
        "geometry": None,
    }
    provider._cache_candidate(candidate)

    verification = provider.verify_candidate("way:123")

    assert not verification["eligible"]
    assert verification["coverage"] == {
        "history": False,
        "sentinel2_imagery": False,
        "metrics": False,
        "ml_model": False,
    }


def test_area_uses_full_polygon_instead_of_fixed_small_waterbody_cap():
    polygon = {
        "type": "Polygon",
        "coordinates": [[
            [0.0, 0.0],
            [0.1, 0.0],
            [0.1, 0.1],
            [0.0, 0.1],
            [0.0, 0.0],
        ]],
    }

    assert _geometry_area_ha(polygon) > 1000


def test_adding_water_body_requires_verified_coverage():
    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(bind=engine)
    session = sessionmaker(bind=engine, autoflush=False)()
    session.add(
        Farm(
            farm_id="F1",
            name="Test Farm",
            location="Test",
            latitude=23.0,
            longitude=72.0,
            area=0.0,
            number_of_ponds=0,
            species="Not specified",
        )
    )
    session.commit()

    candidate = {
        "candidate_id": "way:123",
        "osm_id": "way/123",
        "name": "Test Lake",
        "water_type": "lake",
        "latitude": 23.0,
        "longitude": 72.0,
        "area_ha": 12.5,
        "geometry": {
            "type": "Polygon",
            "coordinates": [[[72.0, 23.0], [72.1, 23.0], [72.1, 23.1], [72.0, 23.0]]],
        },
        "source": "OPENSTREETMAP_NOMINATIM",
    }

    try:
        with patch("app.api.endpoints.lake_catalog_provider.get_candidate", return_value=candidate), patch(
            "app.api.endpoints.lake_catalog_provider.get_verified",
            return_value={"eligible": False, "reasons": ["Insufficient history"]},
        ):
            with pytest.raises(HTTPException) as raised:
                update_water_body_selection(
                    "way:123",
                    WaterBodyActivationSchema(is_active=True),
                    farm_id="F1",
                    db=session,
                )
        assert raised.value.status_code == 409
        assert session.query(WaterBodySelection).count() == 0

        with patch("app.api.endpoints.lake_catalog_provider.get_candidate", return_value=candidate), patch(
            "app.api.endpoints.lake_catalog_provider.get_verified",
            return_value={"eligible": True, "reasons": [], "observations": []},
        ):
            selected = update_water_body_selection(
                "way:123",
                WaterBodyActivationSchema(is_active=True),
                farm_id="F1",
                db=session,
            )

        assert selected["is_active"]
        assert selected["verification"]["eligible"]
        assert session.query(WaterBodySelection).count() == 1
    finally:
        session.close()
        engine.dispose()
