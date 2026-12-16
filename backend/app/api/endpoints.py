from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session
from typing import List, Optional
from datetime import datetime, timezone
import json
import requests

from app.core.config import settings
from app.db.database import get_db
from app.models.models import Farm, Pond, WaterBodySelection
from app.schemas.schemas import (
    FarmSchema, PondSchema, SensorReadingSchema, CO2SequestrationSchema, VerificationScoreSchema,
    CarbonPassportSchema, NWDPStationSchema,
    LiveSettingsSchema, LiveSettingsUpdateSchema, PondActivationUpdateSchema,
    WaterBodyCandidateSchema, WaterBodyActivationSchema, WaterBodySelectionSchema,
)
from app.data.providers.nwdp import nwdp_provider
from app.data.providers.cpcb import cpcb_provider
from app.data.providers.copernicus_s2 import copernicus_s2_provider
from app.data.providers.bhuvan import bhuvan_provider
from app.data.providers.live_weather import live_weather_provider
from app.data.providers.local_ponds import local_ponds_provider
from app.data.providers.lake_catalog import lake_catalog_provider
from app.data.pipeline import environmental_pipeline

router = APIRouter()

def _active_farm_ponds_query(db: Session, farm_id: str):
    return (
        db.query(Pond)
        .filter_by(farm_id=farm_id, is_active=True, is_legacy_simulated=False)
        .order_by(Pond.pond_id.asc())
    )


def _selection_payload(selection: WaterBodySelection) -> dict:
    return {
        "candidate_id": selection.water_body_id,
        "water_body_id": selection.water_body_id,
        "farm_id": selection.farm_id,
        "osm_id": selection.osm_id,
        "name": selection.name,
        "water_type": selection.water_type or "water body",
        "area_ha": selection.area_ha,
        "latitude": selection.latitude,
        "longitude": selection.longitude,
        "source": selection.source,
        "is_active": selection.is_active,
        "verification": json.loads(selection.verification_json),
        "added_at": selection.added_at,
        "updated_at": selection.updated_at,
    }


# ---------------- LIVE DATA SETTINGS ----------------
@router.get("/settings/live", response_model=LiveSettingsSchema)
def get_live_settings():
    """
    Returns runtime configuration for external data feeds, the AOI, and provider cache settings.
    """
    return settings.get_live_settings()


@router.put("/settings/live", response_model=LiveSettingsSchema)
def update_live_settings(payload: LiveSettingsUpdateSchema):
    """
    Updates runtime data settings and clears provider caches when the AOI or data mode changes.
    """
    prev = settings.get_live_settings()
    try:
        updated = settings.update_live_settings(
            data_mode=payload.data_mode,
            aoi_lat=payload.aoi_lat,
            aoi_lon=payload.aoi_lon,
            live_weather_enabled=payload.live_weather_enabled,
            live_weather_cache_seconds=payload.live_weather_cache_seconds,
            live_satellite_enabled=payload.live_satellite_enabled,
            live_satellite_cache_seconds=payload.live_satellite_cache_seconds,
            external_api_timeout_seconds=payload.external_api_timeout_seconds,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))

    live_weather_provider.clear_cache()
    copernicus_s2_provider.clear_cache()
    aoi_changed = (
        abs(prev["aoi_lat"] - updated["aoi_lat"]) > 1e-4
        or abs(prev["aoi_lon"] - updated["aoi_lon"]) > 1e-4
        or prev["data_mode"] != updated["data_mode"]
    )
    if aoi_changed:
        local_ponds_provider.clear_cache()
    return updated


@router.post("/settings/live/refresh")
def refresh_live_data_feeds():
    """Clears source caches; observations are fetched only by an explicit catalog coverage check."""
    live_weather_provider.clear_cache()
    copernicus_s2_provider.clear_cache()
    local_ponds_provider.clear_cache()
    return {
        "status": "refreshed",
        "settings": settings.get_live_settings(),
        "message": "Source caches cleared. Run a coverage check to retrieve water-body observations.",
    }


@router.get("/ponds/discover/local")
def discover_local_ponds(
    lat: Optional[float] = None,
    lon: Optional[float] = None,
    radius_m: int = Query(15000, ge=1000, le=50000),
    limit: int = Query(50, ge=1, le=50),
    force_refresh: bool = False,
):
    """
    Discovers real nearby local ponds and surface water bodies around the given (or configured) coordinates.
    """
    target_lat = settings.AOI_LAT if lat is None else lat
    target_lon = settings.AOI_LON if lon is None else lon
    ponds = local_ponds_provider.discover_nearby_ponds(
        aoi_lat=target_lat,
        aoi_lon=target_lon,
        radius_m=radius_m,
        limit=limit,
        force_refresh=force_refresh,
    )
    return {"aoi": {"latitude": target_lat, "longitude": target_lon}, "count": len(ponds), "ponds": ponds}


@router.get("/water-bodies/catalog/search", response_model=List[WaterBodyCandidateSchema])
def search_water_body_catalog(
    q: str = Query(..., min_length=2, max_length=100),
    limit: int = Query(10, ge=1, le=10),
):
    try:
        return lake_catalog_provider.search_named(q.strip(), limit)
    except requests.RequestException as exc:
        raise HTTPException(
            status_code=503,
            detail="OpenStreetMap name search is temporarily unavailable.",
        ) from exc


@router.get("/water-bodies/catalog/browse", response_model=List[WaterBodyCandidateSchema])
def browse_water_body_catalog(
    lat: float = Query(..., ge=-90, le=90),
    lon: float = Query(..., ge=-180, le=180),
    radius_m: int = Query(15000, ge=1000, le=50000),
    limit: int = Query(50, ge=1, le=50),
):
    try:
        return lake_catalog_provider.browse_nearby(lat, lon, radius_m, limit)
    except (requests.RequestException, RuntimeError) as exc:
        raise HTTPException(
            status_code=503,
            detail="OpenStreetMap water-body browse is temporarily unavailable.",
        ) from exc


@router.post("/water-bodies/catalog/{candidate_id}/verify")
def verify_water_body_catalog_candidate(candidate_id: str):
    try:
        return lake_catalog_provider.verify_candidate(candidate_id)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except requests.RequestException as exc:
        raise HTTPException(
            status_code=503,
            detail="Sentinel-2 scene search is temporarily unavailable.",
        ) from exc


@router.get("/water-bodies/selected", response_model=List[WaterBodySelectionSchema])
def get_selected_water_bodies(
    farm_id: str = Query("ALG-001"),
    db: Session = Depends(get_db),
):
    selections = (
        db.query(WaterBodySelection)
        .filter_by(farm_id=farm_id, is_active=True)
        .order_by(WaterBodySelection.name.asc())
        .all()
    )
    return [_selection_payload(selection) for selection in selections]


@router.patch(
    "/water-bodies/{candidate_id}/active",
    response_model=WaterBodySelectionSchema,
)
def update_water_body_selection(
    candidate_id: str,
    payload: WaterBodyActivationSchema,
    farm_id: str = Query("ALG-001"),
    db: Session = Depends(get_db),
):
    selection = db.query(WaterBodySelection).filter_by(
        water_body_id=candidate_id,
        farm_id=farm_id,
    ).first()

    if not payload.is_active:
        if selection is None:
            raise HTTPException(status_code=404, detail="Water body is not in this project.")
        selection.is_active = False
        selection.updated_at = datetime.now(timezone.utc)
        db.commit()
        db.refresh(selection)
        return _selection_payload(selection)

    verification = lake_catalog_provider.get_verified(candidate_id)
    candidate = lake_catalog_provider.get_candidate(candidate_id)
    if verification is None or candidate is None:
        raise HTTPException(
            status_code=409,
            detail="Check source coverage again before adding this water body.",
        )
    if not verification.get("eligible"):
        raise HTTPException(
            status_code=409,
            detail={
                "message": "This water body does not meet the verified data-coverage requirements.",
                "reasons": verification.get("reasons", []),
            },
        )

    if selection is None:
        selection = WaterBodySelection(
            water_body_id=candidate_id,
            farm_id=farm_id,
            name=candidate["name"],
            osm_id=candidate["osm_id"],
            water_type=candidate.get("water_type"),
            area_ha=candidate["area_ha"],
            latitude=candidate["latitude"],
            longitude=candidate["longitude"],
            source=candidate["source"],
            geometry_json=json.dumps(candidate["geometry"]),
            verification_json=json.dumps(verification, allow_nan=False),
            is_active=True,
        )
        db.add(selection)
    else:
        selection.name = candidate["name"]
        selection.osm_id = candidate["osm_id"]
        selection.water_type = candidate.get("water_type")
        selection.area_ha = candidate["area_ha"]
        selection.latitude = candidate["latitude"]
        selection.longitude = candidate["longitude"]
        selection.source = candidate["source"]
        selection.geometry_json = json.dumps(candidate["geometry"])
        selection.verification_json = json.dumps(verification, allow_nan=False)
        selection.is_active = True
        selection.updated_at = datetime.now(timezone.utc)

    db.commit()
    db.refresh(selection)
    return _selection_payload(selection)


_FALLBACK_CITIES = [
    {"name": "Gandhinagar", "state": "Gujarat", "country": "India", "latitude": 23.2156, "longitude": 72.6369},
    {"name": "Ahmedabad", "state": "Gujarat", "country": "India", "latitude": 23.0225, "longitude": 72.5714},
    {"name": "Surat", "state": "Gujarat", "country": "India", "latitude": 21.1702, "longitude": 72.8311},
    {"name": "Vadodara", "state": "Gujarat", "country": "India", "latitude": 22.3072, "longitude": 73.1812},
    {"name": "Bhuj", "state": "Gujarat", "country": "India", "latitude": 23.2420, "longitude": 69.6669},
    {"name": "Rajkot", "state": "Gujarat", "country": "India", "latitude": 22.3039, "longitude": 70.8022},
    {"name": "Bhavnagar", "state": "Gujarat", "country": "India", "latitude": 21.7645, "longitude": 72.1519},
    {"name": "Jamnagar", "state": "Gujarat", "country": "India", "latitude": 22.4707, "longitude": 70.0577},
    {"name": "Mumbai", "state": "Maharashtra", "country": "India", "latitude": 19.0760, "longitude": 72.8777},
    {"name": "Pune", "state": "Maharashtra", "country": "India", "latitude": 18.5204, "longitude": 73.8567},
    {"name": "Bengaluru", "state": "Karnataka", "country": "India", "latitude": 12.9716, "longitude": 77.5946},
    {"name": "New Delhi", "state": "Delhi", "country": "India", "latitude": 28.6139, "longitude": 77.2090},
    {"name": "Hyderabad", "state": "Telangana", "country": "India", "latitude": 17.3850, "longitude": 78.4867},
    {"name": "Jaipur", "state": "Rajasthan", "country": "India", "latitude": 26.9124, "longitude": 75.7873},
    {"name": "Kochi", "state": "Kerala", "country": "India", "latitude": 9.9312, "longitude": 76.2673},
]


@router.get("/locations/search")
def search_cities(q: str = Query(..., min_length=2, max_length=80)):
    """
    Autocomplete city search backed by Open-Meteo Geocoding API with offline fallback.
    """
    query = q.strip()
    try:
        resp = requests.get(
            "https://geocoding-api.open-meteo.com/v1/search",
            params={"name": query, "count": 6, "language": "en", "format": "json"},
            timeout=settings.EXTERNAL_API_TIMEOUT_SECONDS,
        )
        resp.raise_for_status()
        results = resp.json().get("results") or []
        suggestions = []
        for item in results:
            name = item.get("name")
            if not name:
                continue
            state = item.get("admin1") or ""
            country = item.get("country") or ""
            parts = [p for p in [name, state, country] if p]
            suggestions.append({
                "name": name,
                "state": state,
                "country": country,
                "latitude": round(float(item["latitude"]), 4),
                "longitude": round(float(item["longitude"]), 4),
                "display_name": ", ".join(parts),
            })
        if suggestions:
            return {"query": query, "results": suggestions}
    except Exception:
        pass

    q_lower = query.lower()
    fallback = [
        {**c, "display_name": f"{c['name']}, {c['state']}, {c['country']}"}
        for c in _FALLBACK_CITIES
        if q_lower in c["name"].lower() or q_lower in c["state"].lower()
    ][:6]
    return {"query": query, "results": fallback}


# ---------------- REAL NWDP / LIVE ENVIRONMENTAL TELEMETRY ----------------
@router.get("/environmental/nwdp/context")
def get_nwdp_environmental_context(force_refresh: bool = False):
    """
    Returns full 4-parameter environmental context (Temperature, Solar Radiation, Rainfall, Humidity)
    using live Open-Meteo data when DATA_MODE=LIVE, or NWDP historical archive fallback.
    """
    return environmental_pipeline.get_environmental_context(
        aoi_lat=settings.AOI_LAT,
        aoi_lon=settings.AOI_LON,
        force_refresh=force_refresh,
    )

@router.get("/environmental/nwdp/station", response_model=NWDPStationSchema)
def get_nwdp_nearest_station():
    """
    Returns spatial matching details for the nearest real NWDP hydro-met station to the configured AOI.
    """
    matched = nwdp_provider.find_nearest_station_to_aoi(settings.AOI_LAT, settings.AOI_LON)
    if not matched:
        raise HTTPException(status_code=404, detail="No NWDP station found")
    return matched

@router.get("/environmental/nwdp/stations", response_model=List[NWDPStationSchema])
def get_nwdp_all_stations():
    """
    Returns metadata for all available NWDP stations in Gujarat.
    """
    return nwdp_provider.get_stations(settings.AOI_LAT, settings.AOI_LON)

@router.get("/environmental/nwdp/telemetry")
def get_nwdp_latest_telemetry():
    """
    Returns latest canonical temperature observation (live Open-Meteo in LIVE mode, or nearest NWDP station).
    """
    env_ctx = environmental_pipeline.get_environmental_context(
        aoi_lat=settings.AOI_LAT,
        aoi_lon=settings.AOI_LON,
    )
    if env_ctx.get("is_live"):
        temp_param = env_ctx["parameters"]["temperature"]
        return {
            "station_id": temp_param["station_id"],
            "station_name": temp_param["station_name"],
            "timestamp": env_ctx["timestamp"],
            "parameter": "temperature",
            "value": temp_param["value"],
            "unit": temp_param["unit"],
            "source": env_ctx["source"],
            "is_live": True,
            "station_distance_km": 0.0,
        }
    matched = nwdp_provider.find_nearest_station_to_aoi(settings.AOI_LAT, settings.AOI_LON)
    station_id = matched["station_id"] if matched else "NWDP-GJ-001"
    obs = nwdp_provider.get_temperature_at_timestamp(station_id)
    obs["station_distance_km"] = matched["distance_km"] if matched else 2.33
    obs["is_live"] = False
    return obs

# ---------------- REAL CPCB GUJARAT SURFACE WATER QUALITY ----------------
@router.get("/environmental/cpcb/water-quality")
def get_cpcb_water_quality_baseline():
    """
    Returns Central Pollution Control Board (CPCB) empirical chemical & physical water quality baseline
    measured at the nearest Gujarat station (Sabarmati at Gandhinagar).
    """
    return cpcb_provider.get_water_quality_baseline(settings.AOI_LAT, settings.AOI_LON)

@router.get("/environmental/cpcb/stations")
def get_cpcb_all_stations():
    """
    Returns all CPCB surface water monitoring stations across Gujarat rivers and reservoirs.
    """
    return cpcb_provider.get_stations()

# ---------------- COPERNICUS SENTINEL-2 REMOTE SENSING ----------------
@router.get("/environmental/copernicus/sentinel2")
def get_copernicus_sentinel2_observation():
    raise HTTPException(
        status_code=410,
        detail="Metadata-only reflectance proxies are retired. Use the source-verified water-body catalog.",
    )

# ---------------- ISRO BHUVAN GEOSPATIAL FOUNDATION ----------------
@router.get("/environmental/bhuvan/water-context")
def get_bhuvan_geospatial_context():
    """
    Returns ISRO / NRSC Bhuvan geospatial foundation context:
    WMS endpoints, Sabarmati river basin hydrology, and proximity to regional surface water bodies.
    """
    return bhuvan_provider.get_regional_water_context(settings.AOI_LAT, settings.AOI_LON)

# ---------------- ML MODEL EVALUATION (ZENODO DATASET) ----------------
@router.get("/ml/biomass/evaluation")
def get_biomass_ml_evaluation():
    raise HTTPException(
        status_code=410,
        detail="The telemetry-trained biomass model and its reported metrics have been retired.",
    )

# ---------------- FARMS ----------------
@router.get("/farms", response_model=List[FarmSchema])
def get_farms(db: Session = Depends(get_db)):
    return db.query(Farm).all()

@router.get("/farms/{farm_id}", response_model=FarmSchema)
def get_farm(farm_id: str, db: Session = Depends(get_db)):
    farm = db.query(Farm).filter_by(farm_id=farm_id).first()
    if not farm:
        raise HTTPException(status_code=404, detail="Farm not found")
    return farm

# ---------------- PONDS ----------------
@router.get("/farms/{farm_id}/ponds", response_model=List[PondSchema])
def get_farm_ponds(farm_id: str, db: Session = Depends(get_db)):
    return _active_farm_ponds_query(db, farm_id).all()


@router.get("/farms/{farm_id}/ponds/available", response_model=List[PondSchema])
def get_available_farm_ponds(farm_id: str):
    raise HTTPException(
        status_code=410,
        detail=f"Unverified pond records for {farm_id} cannot be added. Use the source-verified water-body catalog.",
    )


@router.patch(
    "/farms/{farm_id}/ponds/{pond_id}/active",
    response_model=PondSchema,
)
def update_farm_pond_activation(
    farm_id: str,
    pond_id: str,
    payload: PondActivationUpdateSchema,
    db: Session = Depends(get_db),
):
    pond = db.query(Pond).filter_by(farm_id=farm_id, pond_id=pond_id).first()
    if not pond:
        raise HTTPException(status_code=404, detail="Water body not found")

    if payload.is_active:
        raise HTTPException(
            status_code=409,
            detail="Use the source-verified water-body catalog to add water bodies.",
        )

    if pond.is_active and not payload.is_active:
        active_count = _active_farm_ponds_query(db, farm_id).count()
        if active_count <= 1:
            raise HTTPException(status_code=409, detail="At least one water body must remain active")

    pond.is_active = payload.is_active
    db.flush()
    farm = db.query(Farm).filter_by(farm_id=farm_id).first()
    active_ponds = _active_farm_ponds_query(db, farm_id).all()
    if farm:
        farm.number_of_ponds = len(active_ponds)
        farm.area = round(sum(active_pond.area for active_pond in active_ponds), 2)
    db.commit()
    db.refresh(pond)
    return pond

@router.get("/ponds/{pond_id}", response_model=PondSchema)
def get_pond(pond_id: str, db: Session = Depends(get_db)):
    pond = db.query(Pond).filter_by(pond_id=pond_id).first()
    if not pond:
        raise HTTPException(status_code=404, detail="Pond not found")
    if pond.is_legacy_simulated:
        raise HTTPException(
            status_code=410,
            detail="This record contains legacy simulated telemetry and is excluded from current evidence.",
        )
    return pond

# ---------------- RETIRED SIMULATION AND UNCALIBRATED OUTPUTS ----------------
@router.get("/ponds/{pond_id}/sensors/latest", response_model=SensorReadingSchema)
def get_latest_sensor_reading(pond_id: str):
    raise HTTPException(
        status_code=410,
        detail=f"Live sensor telemetry is retired. Historical readings for {pond_id} remain stored as legacy data.",
    )


@router.get("/ponds/{pond_id}/sensors/history", response_model=List[SensorReadingSchema])
def get_sensor_history(pond_id: str):
    raise HTTPException(
        status_code=410,
        detail=f"Legacy sensor history for {pond_id} is excluded from current evidence and predictions.",
    )


@router.post("/sensors/tick")
def trigger_sensor_simulation_tick():
    raise HTTPException(status_code=410, detail="Simulated telemetry has been retired.")


@router.get("/ponds/{pond_id}/imagery")
def get_pond_imagery_analysis(pond_id: str):
    raise HTTPException(
        status_code=410,
        detail=f"Synthetic imagery proxies for {pond_id} are retired; use the pixel-derived catalog observations.",
    )


@router.get("/ponds/{pond_id}/imagery/tile")
def get_pond_imagery_tile(pond_id: str):
    raise HTTPException(status_code=410, detail=f"Generated imagery tiles for {pond_id} have been retired.")


@router.get("/ponds/{pond_id}/species")
def get_pond_species_detection(pond_id: str):
    raise HTTPException(
        status_code=410,
        detail=f"Species and purity predictions for {pond_id} require validated spectral calibration.",
    )


@router.get("/ponds/{pond_id}/crypto-anchor")
def get_pond_crypto_anchor(pond_id: str):
    raise HTTPException(status_code=410, detail=f"Synthetic audit anchors for {pond_id} have been retired.")


@router.get("/biomass-fate")
@router.get("/biomass/fate")
def get_biomass_fate():
    raise HTTPException(
        status_code=410,
        detail="Carbon-fate accounting is unavailable until a validated biomass estimate exists.",
    )

# ---------------- BIOMASS PREDICTION & DATA FUSION ----------------
@router.get("/ponds/{pond_id}/biomass")
def get_pond_biomass_fusion(pond_id: str):
    raise HTTPException(
        status_code=410,
        detail=f"Telemetry-based biomass fusion for {pond_id} has been retired; no concentration model is calibrated.",
    )

# ---------------- CO2 SEQUESTRATION ENGINE ----------------
@router.get("/ponds/{pond_id}/carbon", response_model=CO2SequestrationSchema)
def get_pond_carbon_sequestration(pond_id: str):
    raise HTTPException(
        status_code=410,
        detail=f"CO₂ estimates for {pond_id} are unavailable without calibrated chlorophyll-a and carbon data.",
    )

@router.get("/farms/{farm_id}/carbon", response_model=CO2SequestrationSchema)
def get_farm_carbon_sequestration(farm_id: str):
    raise HTTPException(
        status_code=410,
        detail=f"Farm CO₂ estimates for {farm_id} are unavailable without calibrated lake-specific chlorophyll-a data.",
    )

# ---------------- ANOMALIES ----------------
@router.get("/ponds/{pond_id}/anomalies")
def get_pond_anomalies(pond_id: str):
    raise HTTPException(status_code=410, detail=f"Sensor-derived anomaly outputs for {pond_id} are retired.")

@router.get("/farms/{farm_id}/anomalies")
def get_farm_anomalies(farm_id: str):
    raise HTTPException(status_code=410, detail=f"Sensor-derived anomaly records for {farm_id} are retired.")

# ---------------- VERIFICATION ENGINE ----------------
@router.get("/ponds/{pond_id}/verification", response_model=VerificationScoreSchema)
def get_pond_verification(pond_id: str):
    raise HTTPException(
        status_code=410,
        detail=f"Synthetic sensor/image verification scores for {pond_id} have been retired.",
    )

@router.get("/farms/{farm_id}/verification", response_model=VerificationScoreSchema)
def get_farm_verification(farm_id: str):
    raise HTTPException(
        status_code=410,
        detail=f"Cross-source verification scores for {farm_id} are unavailable without calibrated biomass estimates.",
    )

# ---------------- PASSPORT & REPORTS ----------------
@router.get("/farms/{farm_id}/passport", response_model=CarbonPassportSchema)
def get_farm_carbon_passport(farm_id: str):
    raise HTTPException(
        status_code=410,
        detail=f"A carbon passport for {farm_id} requires calibrated biomass and CO₂ evidence that is not currently available.",
    )

@router.get("/reports/html")
def download_html_report(farm_id: str = "ALG-001"):
    raise HTTPException(
        status_code=410,
        detail=f"Carbon reports for {farm_id} are unavailable until calibrated biomass and CO₂ evidence exists.",
    )
