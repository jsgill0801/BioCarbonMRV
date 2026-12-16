from sqlalchemy import inspect, text

from app.core.config import settings
from app.db.database import Base, SessionLocal, engine
from app.models.models import Farm


def _ensure_pond_geo_columns() -> None:
    """Adds columns required by newer application versions to existing pond tables."""
    required = {
        "latitude": "FLOAT",
        "longitude": "FLOAT",
        "water_type": "VARCHAR",
        "distance_km": "FLOAT",
        "source": "VARCHAR",
        "osm_id": "VARCHAR",
        "polygon_json": "TEXT",
        "is_active": "BOOLEAN NOT NULL DEFAULT TRUE",
        "is_legacy_simulated": "BOOLEAN NOT NULL DEFAULT FALSE",
    }
    with engine.begin() as conn:
        cols = {column["name"] for column in inspect(conn).get_columns("ponds")}
        for col_name, col_type in required.items():
            if col_name not in cols:
                conn.execute(text(f"ALTER TABLE ponds ADD COLUMN {col_name} {col_type}"))


def seed_database() -> None:
    Base.metadata.create_all(bind=engine)
    _ensure_pond_geo_columns()

    with engine.begin() as conn:
        conn.execute(
            text(
                """
                UPDATE ponds
                SET is_legacy_simulated = TRUE, is_active = FALSE
                WHERE EXISTS (
                    SELECT 1
                    FROM sensor_readings
                    WHERE sensor_readings.pond_id = ponds.pond_id
                )
                """
            )
        )

    db = SessionLocal()
    try:
        farm = db.query(Farm).filter_by(farm_id="ALG-001").first()
        if farm is None:
            farm = Farm(
                farm_id="ALG-001",
                name="Gujarat Algae Farm",
                location="Gujarat, India",
                latitude=settings.AOI_LAT,
                longitude=settings.AOI_LON,
                area=0.0,
                number_of_ponds=0,
                species="Not specified",
            )
            db.add(farm)
        else:
            farm.number_of_ponds = 0
            farm.area = 0.0
        db.commit()
    finally:
        db.close()
