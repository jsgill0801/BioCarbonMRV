import json
import random
import math
from datetime import datetime, timedelta, timezone
from sqlalchemy import inspect, text
from sqlalchemy.orm import Session
from app.core.config import settings
from app.models.models import Farm, Pond, SensorReading, AnomalyEvent
from app.db.database import SessionLocal, engine, Base
from app.data.providers.local_ponds import local_ponds_provider
from app.ml.biomass_model import biomass_ml_model


def _ensure_pond_geo_columns() -> None:
    """Safely adds geospatial and activation columns to existing ponds tables."""
    required = {
        "latitude": "FLOAT",
        "longitude": "FLOAT",
        "water_type": "VARCHAR",
        "distance_km": "FLOAT",
        "source": "VARCHAR",
        "osm_id": "VARCHAR",
        "polygon_json": "TEXT",
        "is_active": "BOOLEAN NOT NULL DEFAULT TRUE",
    }
    with engine.begin() as conn:
        cols = {column["name"] for column in inspect(conn).get_columns("ponds")}
        for col_name, col_type in required.items():
            if col_name not in cols:
                conn.execute(text(f"ALTER TABLE ponds ADD COLUMN {col_name} {col_type}"))


def sync_local_ponds_for_aoi(
    db: Session,
    aoi_lat: float,
    aoi_lon: float,
    force_refresh: bool = False,
):
    """
    Discovers real nearby local water bodies/ponds around (aoi_lat, aoi_lon) via Overpass API
    (with regional fallback) and syncs them onto the farm's P01..P06 pond records.
    """
    Base.metadata.create_all(bind=engine)
    _ensure_pond_geo_columns()
    discovered = local_ponds_provider.discover_nearby_ponds(
        aoi_lat=aoi_lat,
        aoi_lon=aoi_lon,
        limit=6,
        force_refresh=force_refresh,
    )
    farm = db.query(Farm).filter_by(farm_id="ALG-001").first()
    if farm:
        farm.latitude = float(aoi_lat)
        farm.longitude = float(aoi_lon)

    ponds = db.query(Pond).filter_by(farm_id="ALG-001").order_by(Pond.pond_id.asc()).all()
    for idx, pond in enumerate(ponds):
        if idx >= len(discovered):
            break
        match = discovered[idx]
        pond.name = match["name"]
        pond.area = match["area"]
        pond.latitude = match["latitude"]
        pond.longitude = match["longitude"]
        pond.water_type = match["water_type"]
        pond.distance_km = match["distance_km"]
        pond.source = match["source"]
        pond.osm_id = match["osm_id"]
        pond.polygon_json = json.dumps(match["polygon"])

    if farm:
        active_ponds = [pond for pond in ponds if pond.is_active]
        farm.number_of_ponds = len(active_ponds)
        farm.area = round(sum(pond.area for pond in active_ponds), 2)

    db.commit()
    return ponds


def math_sin_hour(hour: int) -> float:
    return math.sin((hour - 8) * math.pi / 12.0)


def seed_database():
    Base.metadata.create_all(bind=engine)
    _ensure_pond_geo_columns()
    db: Session = SessionLocal()

    # Check if already seeded
    if db.query(Farm).filter_by(farm_id="ALG-001").first():
        sync_local_ponds_for_aoi(db, settings.AOI_LAT, settings.AOI_LON)
        print("Database already seeded (synced local ponds for AOI).")
        db.close()
        return

    print("Discovering local ponds & seeding Algae Farm (ALG-001)...")
    discovered_ponds = local_ponds_provider.discover_nearby_ponds(settings.AOI_LAT, settings.AOI_LON, limit=6)

    farm = Farm(
        farm_id="ALG-001",
        name="Gujarat Algae Farm",
        location="Gujarat, India",
        latitude=settings.AOI_LAT,
        longitude=settings.AOI_LON,
        area=round(sum(p["area"] for p in discovered_ponds), 2) or 10.5,
        number_of_ponds=6,
        species="Chlorella vulgaris"
    )
    db.add(farm)

    base_slots = [
        {"id": "P01", "depth": 0.35, "species": "Chlorella vulgaris", "status": "HEALTHY", "baseline": 1.5, "current": 2.45},
        {"id": "P02", "depth": 0.35, "species": "Chlorella vulgaris", "status": "HEALTHY", "baseline": 1.5, "current": 2.30},
        {"id": "P03", "depth": 0.35, "species": "Chlorella vulgaris", "status": "HEALTHY", "baseline": 1.4, "current": 2.25},
        {"id": "P04", "depth": 0.35, "species": "Chlorella vulgaris", "status": "CRITICAL", "baseline": 1.5, "current": 1.42},
        {"id": "P05", "depth": 0.35, "species": "Chlorella vulgaris", "status": "HEALTHY", "baseline": 1.4, "current": 2.15},
        {"id": "P06", "depth": 0.35, "species": "Chlorella vulgaris", "status": "WARNING", "baseline": 1.4, "current": 1.75},
    ]

    ponds_config = []
    for idx, slot in enumerate(base_slots):
        local = discovered_ponds[idx] if idx < len(discovered_ponds) else None
        ponds_config.append({
            **slot,
            "name": local["name"] if local else f"Local Pond {idx + 1:02d}",
            "area": local["area"] if local else 1.75,
            "latitude": local["latitude"] if local else settings.AOI_LAT,
            "longitude": local["longitude"] if local else settings.AOI_LON,
            "water_type": local["water_type"] if local else "pond",
            "distance_km": local["distance_km"] if local else 0.0,
            "source": local["source"] if local else "REGIONAL_ARCHIVE_FALLBACK",
            "osm_id": local["osm_id"] if local else f"local/{idx + 1}",
            "polygon_json": json.dumps(local["polygon"]) if local else None,
        })

    for p in ponds_config:
        pond = Pond(
            pond_id=p["id"],
            farm_id="ALG-001",
            name=p["name"],
            area=p["area"],
            depth=p["depth"],
            species=p["species"],
            status=p["status"],
            baseline_biomass=p["baseline"],
            current_biomass=p["current"],
            latitude=p["latitude"],
            longitude=p["longitude"],
            water_type=p["water_type"],
            distance_km=p["distance_km"],
            source=p["source"],
            osm_id=p["osm_id"],
            polygon_json=p["polygon_json"],
        )
        db.add(pond)

    db.commit()

    now = datetime.now(timezone.utc)
    start_time = now - timedelta(days=30)

    readings_to_insert = []
    ml_training_data = []

    from app.data.pipeline import environmental_pipeline

    for p in ponds_config:
        p_id = p["id"]
        is_p04 = (p_id == "P04")
        is_p06 = (p_id == "P06")

        current_time = start_time
        current_bio = p["baseline"]

        while current_time <= now:
            # Query REAL NWDP Environmental Telemetry for this historical timestamp
            env_ctx = environmental_pipeline.get_environmental_context(current_time)
            env_params = env_ctx["parameters"]
            real_temp = env_params["temperature"]["value"]
            real_solar = env_params["solar_radiation"]["value"]

            temp = real_temp
            ph = round(8.2 + random.uniform(-0.2, 0.2), 2)
            do = round(7.5 + random.uniform(-0.5, 0.5), 1)
            turbidity = round(55.0 + random.uniform(-5.0, 5.0), 1)
            co2 = round(450.0 + random.uniform(-20, 20), 1)
            light = real_solar
            water_level = round(0.35 + random.uniform(-0.02, 0.02), 2)

            if is_p04 and (now - current_time) <= timedelta(days=3):
                temp = round(31.8 + random.uniform(-0.3, 0.3), 1)
                ph = round(9.3 + random.uniform(-0.1, 0.1), 2)
                do = round(4.8 + random.uniform(-0.3, 0.3), 1)
                days_ago = (now - current_time).total_seconds() / 86400.0
                current_bio = round(1.42 + (days_ago / 3.0) * (2.4 - 1.42), 2)
            elif is_p06 and (now - current_time) <= timedelta(days=2):
                temp = round(30.6 + random.uniform(-0.2, 0.2), 1)
                ph = round(8.85 + random.uniform(-0.1, 0.1), 2)
                current_bio = round(1.75 + random.uniform(-0.05, 0.05), 2)
            else:
                days_progress = (current_time - start_time).total_seconds() / (30 * 86400.0)
                current_bio = round(p["baseline"] + days_progress * (p["current"] - p["baseline"]) + random.uniform(-0.03, 0.03), 2)

            readings_to_insert.append(SensorReading(
                pond_id=p_id,
                timestamp=current_time,
                temperature=temp,
                ph=ph,
                dissolved_oxygen=do,
                turbidity=turbidity,
                co2_concentration=co2,
                light_intensity=light,
                biomass_density=current_bio,
                water_level=water_level
            ))

            ml_training_data.append({
                "temperature": temp,
                "ph": ph,
                "dissolved_oxygen": do,
                "turbidity": turbidity,
                "co2_concentration": co2,
                "light_intensity": light,
                "previous_biomass": current_bio - 0.02,
                "water_level": water_level,
                "target_biomass": current_bio
            })

            current_time += timedelta(hours=6) # 6-hour interval

    db.bulk_save_objects(readings_to_insert)

    # Add Anomaly Events
    db.add(AnomalyEvent(
        pond_id="P04",
        timestamp=now - timedelta(hours=6),
        severity="CRITICAL",
        title="Pond 04: Critical Thermal & pH Stress Anomaly",
        explanation="Productivity decline likely caused by pH + temperature stress. pH elevated to 9.3 (11% shift), water temperature spiked to 31.8°C. Biomass density collapsed 31% (2.4 g/L to 1.42 g/L). Estimated impact: 7.3 kg CO₂/day capture reduction.",
        estimated_capture_loss_kg=7.3,
        resolved=False
    ))

    db.add(AnomalyEvent(
        pond_id="P06",
        timestamp=now - timedelta(hours=12),
        severity="WARNING",
        title="Pond 06: pH Approaching Upper Threshold",
        explanation="pH rising to 8.85 (near max threshold 9.0). Water temperature 30.6°C. Growth rate slowed by 12%. Estimated impact: 2.1 kg CO₂/day capture reduction.",
        estimated_capture_loss_kg=2.1,
        resolved=False
    ))

    db.commit()

    print("Training RandomForest ML Biomass Model on 30-day historical dataset...")
    biomass_ml_model.train(ml_training_data)

    db.close()
    print("Database seeding completed successfully.")
