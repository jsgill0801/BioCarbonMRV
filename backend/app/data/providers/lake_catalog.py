import logging
import math
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timedelta, timezone
from threading import RLock
from typing import Any, Dict, Iterable, List, Optional, Tuple

import numpy as np
import rasterio
import requests
from affine import Affine
from rasterio.enums import Resampling
from rasterio.errors import RasterioError, WindowError
from rasterio.features import geometry_mask, geometry_window
from rasterio.warp import reproject, transform_geom
from rasterio.windows import bounds as window_bounds, from_bounds
from rasterio.windows import transform as window_transform
from sklearn.ensemble import RandomForestRegressor
from sklearn.model_selection import TimeSeriesSplit

from app.core.config import settings
from app.data.providers.local_ponds import local_ponds_provider

logger = logging.getLogger("lake_catalog")

EARTH_SEARCH_URL = "https://earth-search.aws.element84.com/v1/search"
NOMINATIM_SEARCH_URL = "https://nominatim.openstreetmap.org/search"
EARTH_RADIUS_M = 6_371_008.8
HISTORY_DAYS = 365
MIN_HISTORY_OBSERVATIONS = 12
MIN_HISTORY_SPAN_DAYS = 180
MIN_VALID_PIXELS = 3
MAX_GRID_DIMENSION = 512


def _coordinates(geometry: Dict[str, Any]) -> Iterable[Tuple[float, float]]:
    pending = [geometry.get("coordinates", [])]
    while pending:
        value = pending.pop()
        if isinstance(value, (list, tuple)):
            if len(value) >= 2 and all(isinstance(part, (int, float)) for part in value[:2]):
                yield float(value[0]), float(value[1])
            else:
                pending.extend(value)


def _geometry_area_ha(geometry: Optional[Dict[str, Any]]) -> float:
    if not geometry:
        return 0.0
    polygons = geometry.get("coordinates")
    if geometry.get("type") == "Polygon":
        polygons = [polygons]
    if geometry.get("type") != "MultiPolygon" and geometry.get("type") != "Polygon":
        return 0.0

    total_area_m2 = 0.0
    for polygon in polygons or []:
        for ring_index, ring in enumerate(polygon):
            ring_area = 0.0
            for index in range(len(ring) - 1):
                lon1, lat1 = map(math.radians, ring[index][:2])
                lon2, lat2 = map(math.radians, ring[index + 1][:2])
                ring_area += (lon2 - lon1) * (2 + math.sin(lat1) + math.sin(lat2))
            ring_area = abs(ring_area) * EARTH_RADIUS_M**2 / 2
            total_area_m2 += ring_area if ring_index == 0 else -ring_area
    return round(max(0.0, total_area_m2) / 10_000.0, 4)


def _geometry_bbox(geometry: Dict[str, Any]) -> List[float]:
    points = list(_coordinates(geometry))
    if not points:
        raise ValueError("Water body boundary has no coordinates")
    longitudes, latitudes = zip(*points)
    if min(longitudes) < -180 or max(longitudes) > 180 or min(latitudes) < -90 or max(latitudes) > 90:
        raise ValueError("Water body boundary coordinates are outside valid ranges")
    return [min(longitudes), min(latitudes), max(longitudes), max(latitudes)]


def _scene_cloud_percent(item: Dict[str, Any]) -> float:
    value = float((item.get("properties") or {}).get("eo:cloud_cover", 100.0))
    return value * 100.0 if 0.0 <= value <= 1.0 else value


def train_index_forecast(observations: List[Dict[str, Any]]) -> Optional[Dict[str, Any]]:
    ordered = sorted(observations, key=lambda item: item["datetime"])
    if len(ordered) < MIN_HISTORY_OBSERVATIONS:
        return None

    dates = [datetime.fromisoformat(item["datetime"].replace("Z", "+00:00")) for item in ordered]
    values = np.asarray([item["ndci"]["value"] for item in ordered], dtype=np.float64)
    ndwi_values = np.asarray([item["ndwi"]["value"] for item in ordered], dtype=np.float64)
    mndwi_values = np.asarray([item["mndwi"]["value"] for item in ordered], dtype=np.float64)

    features = []
    targets = []
    for index in range(2, len(ordered)):
        day_of_year = dates[index].timetuple().tm_yday
        features.append([
            values[index - 1],
            values[index - 2],
            ndwi_values[index - 1],
            mndwi_values[index - 1],
            math.sin(2 * math.pi * day_of_year / 365.25),
            math.cos(2 * math.pi * day_of_year / 365.25),
        ])
        targets.append(values[index])

    x_values = np.asarray(features, dtype=np.float64)
    y_values = np.asarray(targets, dtype=np.float64)
    split_count = min(4, max(2, len(y_values) // 4))
    splitter = TimeSeriesSplit(n_splits=split_count)
    held_out_actual: List[float] = []
    held_out_predicted: List[float] = []

    for train_indices, test_indices in splitter.split(x_values):
        if len(train_indices) < 4:
            continue
        evaluation_model = RandomForestRegressor(
            n_estimators=120,
            min_samples_leaf=2,
            random_state=42,
        )
        evaluation_model.fit(x_values[train_indices], y_values[train_indices])
        held_out_predicted.extend(evaluation_model.predict(x_values[test_indices]).tolist())
        held_out_actual.extend(y_values[test_indices].tolist())

    if len(held_out_actual) < 4:
        return None

    residuals = np.asarray(held_out_predicted) - np.asarray(held_out_actual)
    rmse = float(np.sqrt(np.mean(np.square(residuals))))
    bias = float(np.mean(residuals))
    model = RandomForestRegressor(
        n_estimators=120,
        min_samples_leaf=2,
        random_state=42,
    )
    model.fit(x_values, y_values)

    next_day = dates[-1] + timedelta(days=10)
    day_of_year = next_day.timetuple().tm_yday
    next_features = np.asarray([[
        values[-1],
        values[-2],
        ndwi_values[-1],
        mndwi_values[-1],
        math.sin(2 * math.pi * day_of_year / 365.25),
        math.cos(2 * math.pi * day_of_year / 365.25),
    ]])
    prediction = float(model.predict(next_features)[0])
    centered_residuals = residuals - bias
    lower_residual, upper_residual = np.quantile(centered_residuals, [0.05, 0.95])
    bias_corrected_prediction = prediction - bias

    return {
        "metric": "NDCI",
        "predicted_value": round(bias_corrected_prediction, 6),
        "prediction_interval_90": [
            round(bias_corrected_prediction - float(upper_residual), 6),
            round(bias_corrected_prediction - float(lower_residual), 6),
        ],
        "prediction_date": next_day.date().isoformat(),
        "source_type": "MODELLED",
        "model": "RandomForestRegressor with time-ordered validation",
        "validation": {
            "rmse": round(rmse, 6),
            "bias": round(bias, 6),
            "sample_count": len(held_out_actual),
            "training_observation_count": len(ordered),
            "method": "expanding-window TimeSeriesSplit",
        },
    }


class LakeCatalogProvider:
    def __init__(self) -> None:
        self._lock = RLock()
        self._nominatim_lock = RLock()
        self._candidates: Dict[str, Tuple[float, Dict[str, Any]]] = {}
        self._verified: Dict[str, Tuple[float, Dict[str, Any]]] = {}
        self._cache_ttl_seconds = 1800
        self._last_nominatim_request = 0.0

    def _cache_candidate(self, candidate: Dict[str, Any]) -> Dict[str, Any]:
        candidate_id = candidate["candidate_id"]
        with self._lock:
            self._candidates[candidate_id] = (time.monotonic(), candidate)
        return candidate

    def get_candidate(self, candidate_id: str) -> Optional[Dict[str, Any]]:
        with self._lock:
            cached = self._candidates.get(candidate_id)
        if cached is None or time.monotonic() - cached[0] > self._cache_ttl_seconds:
            return None
        return dict(cached[1])

    def get_verified(self, candidate_id: str) -> Optional[Dict[str, Any]]:
        with self._lock:
            cached = self._verified.get(candidate_id)
        if cached is None or time.monotonic() - cached[0] > self._cache_ttl_seconds:
            return None
        return dict(cached[1])

    def search_named(self, query: str, limit: int = 10) -> List[Dict[str, Any]]:
        with self._nominatim_lock:
            wait_seconds = 1.05 - (time.monotonic() - self._last_nominatim_request)
            if wait_seconds > 0:
                time.sleep(wait_seconds)
            try:
                response = requests.get(
                    NOMINATIM_SEARCH_URL,
                    params={
                        "q": query,
                        "format": "jsonv2",
                        "limit": min(10, max(1, limit)),
                        "polygon_geojson": 1,
                        "addressdetails": 1,
                        "extratags": 1,
                    },
                    headers={"User-Agent": "BioCarbonMRV/1.0 (water-body data catalog)"},
                    timeout=max(settings.EXTERNAL_API_TIMEOUT_SECONDS, 15.0),
                )
            finally:
                self._last_nominatim_request = time.monotonic()
        response.raise_for_status()
        results = response.json()
        candidates = []
        for item in results:
            osm_type = str(item.get("osm_type", "")).lower()
            osm_id = str(item.get("osm_id", ""))
            geometry = item.get("geojson")
            water_type = str(item.get("type") or item.get("class") or "water body").lower()
            if osm_type not in {"way", "relation"} or not osm_id:
                continue
            if not isinstance(geometry, dict) or geometry.get("type") not in {"Polygon", "MultiPolygon"}:
                continue
            try:
                bbox = _geometry_bbox(geometry)
                area_ha = _geometry_area_ha(geometry)
            except (TypeError, ValueError):
                continue
            centroid = item.get("lat"), item.get("lon")
            if centroid[0] is None or centroid[1] is None:
                continue

            candidate = {
                "candidate_id": f"{osm_type}:{osm_id}",
                "osm_id": f"{osm_type}/{osm_id}",
                "name": str(item.get("name") or item.get("display_name", "Unnamed water body").split(",")[0]),
                "water_type": water_type,
                "latitude": float(centroid[0]),
                "longitude": float(centroid[1]),
                "area_ha": area_ha,
                "geometry": geometry,
                "bbox": bbox,
                "source": "OPENSTREETMAP_NOMINATIM",
            }
            candidates.append(self._cache_candidate(candidate))
        return candidates

    def browse_nearby(
        self,
        latitude: float,
        longitude: float,
        radius_m: int = 15000,
        limit: int = 50,
    ) -> List[Dict[str, Any]]:
        discovered = local_ponds_provider.discover_nearby_ponds(
            aoi_lat=latitude,
            aoi_lon=longitude,
            radius_m=radius_m,
            limit=limit,
        )
        candidates = []
        for item in discovered:
            geometry = {
                "type": "Polygon",
                "coordinates": [item["polygon"]],
            }
            candidate = {
                "candidate_id": str(item["osm_id"]).replace("/", ":"),
                "osm_id": item["osm_id"],
                "name": item["name"],
                "water_type": item["water_type"],
                "latitude": item["latitude"],
                "longitude": item["longitude"],
                "area_ha": item["area"],
                "geometry": geometry,
                "bbox": _geometry_bbox(geometry),
                "source": item["source"],
                "distance_km": item["distance_km"],
            }
            candidates.append(self._cache_candidate(candidate))
        return candidates

    def _search_scenes(self, bbox: List[float]) -> List[Dict[str, Any]]:
        end = datetime.now(timezone.utc)
        start = end - timedelta(days=HISTORY_DAYS)
        payload: Dict[str, Any] = {
            "collections": ["sentinel-2-l2a"],
            "bbox": bbox,
            "datetime": f"{start.isoformat()}/{end.isoformat()}",
            "limit": 100,
        }
        items: List[Dict[str, Any]] = []
        for _ in range(4):
            response = requests.post(
                EARTH_SEARCH_URL,
                json=payload,
                headers={"Content-Type": "application/json"},
                timeout=max(settings.EXTERNAL_API_TIMEOUT_SECONDS, 20.0),
            )
            response.raise_for_status()
            page = response.json()
            items.extend(page.get("features") or [])
            next_link = next((link for link in page.get("links", []) if link.get("rel") == "next"), None)
            if not next_link:
                break
            payload = next_link.get("body") or payload
            payload["token"] = next_link.get("body", {}).get("token")
        return items

    @staticmethod
    def _monthly_scene_sample(items: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
        by_month: Dict[str, Dict[str, Any]] = {}
        for item in items:
            properties = item.get("properties") or {}
            acquired = properties.get("datetime")
            if not acquired:
                continue
            month = str(acquired)[:7]
            current = by_month.get(month)
            if current is None or _scene_cloud_percent(item) < _scene_cloud_percent(current):
                by_month[month] = item
        return [by_month[key] for key in sorted(by_month)]

    @staticmethod
    def _band_scale(asset: Dict[str, Any]) -> Tuple[float, float]:
        bands = asset.get("raster:bands") or []
        if not bands:
            return 1.0, 0.0
        return float(bands[0].get("scale", 1.0)), float(bands[0].get("offset", 0.0))

    def _read_aligned_band(
        self,
        asset: Dict[str, Any],
        shape: Tuple[int, int],
        target_transform: Any,
        target_crs: Any,
        resampling: Resampling = Resampling.bilinear,
    ) -> np.ndarray:
        href = asset.get("href")
        if not isinstance(href, str) or not href.startswith("https://"):
            raise ValueError("Sentinel-2 band asset is not an HTTPS COG")
        with rasterio.open(href) as source:
            values = np.zeros(shape, dtype=np.float32)
            source_window = from_bounds(
                *window_bounds(rasterio.windows.Window(0, 0, shape[1], shape[0]), target_transform),
                transform=source.transform,
            ).round_offsets().round_lengths()
            source_window = source_window.intersection(
                rasterio.windows.Window(0, 0, source.width, source.height)
            )
            if source_window.width <= 0 or source_window.height <= 0:
                return values
            source_values = source.read(
                1,
                window=source_window,
                out_shape=shape,
                resampling=resampling,
            )
            source_transform = source.window_transform(source_window) * Affine.scale(
                source_window.width / shape[1],
                source_window.height / shape[0],
            )
            reproject(
                source=source_values,
                destination=values,
                src_transform=source_transform,
                src_crs=source.crs,
                src_nodata=source.nodata,
                dst_transform=target_transform,
                dst_crs=target_crs,
                dst_nodata=0,
                resampling=resampling,
            )
        scale, offset = self._band_scale(asset)
        return values * scale + offset

    def _extract_observation(
        self,
        item: Dict[str, Any],
        geometry: Dict[str, Any],
    ) -> Optional[Dict[str, Any]]:
        assets = item.get("assets") or {}
        required = ("green", "red", "rededge1", "nir", "swir16", "scl")
        if any(not isinstance(assets.get(key), dict) for key in required):
            return None

        green_asset = assets["green"]
        green_href = green_asset.get("href")
        if not isinstance(green_href, str) or not green_href.startswith("https://"):
            return None

        with rasterio.open(green_href) as reference:
            projected_geometry = transform_geom("EPSG:4326", reference.crs, geometry)
            try:
                window = geometry_window(reference, [projected_geometry])
            except WindowError:
                return None
            window = window.intersection(rasterio.windows.Window(0, 0, reference.width, reference.height))
            if window.width <= 0 or window.height <= 0:
                return None
            downsample = max(
                1.0,
                window.width / MAX_GRID_DIMENSION,
                window.height / MAX_GRID_DIMENSION,
            )
            output_shape = (
                max(1, math.ceil(window.height / downsample)),
                max(1, math.ceil(window.width / downsample)),
            )
            green_raw = reference.read(
                1,
                window=window,
                out_shape=output_shape,
                resampling=Resampling.average,
            )
            output_transform = window_transform(window, reference.transform) * Affine.scale(
                window.width / output_shape[1],
                window.height / output_shape[0],
            )
            pixel_size_m = float(reference.res[0]) * downsample
            inside_polygon = geometry_mask(
                [projected_geometry],
                out_shape=green_raw.shape,
                transform=output_transform,
                invert=True,
            )
            if int(np.count_nonzero(inside_polygon)) < MIN_VALID_PIXELS:
                return None
            scl = self._read_aligned_band(
                assets["scl"],
                green_raw.shape,
                output_transform,
                reference.crs,
                resampling=Resampling.nearest,
            ).round().astype(np.uint8)
            water = (scl == 6) & inside_polygon
            if int(np.count_nonzero(water)) < MIN_VALID_PIXELS:
                return None
            green_scale, green_offset = self._band_scale(green_asset)
            green = green_raw.astype(np.float32) * green_scale + green_offset
            green_valid = green_raw != reference.nodata if reference.nodata is not None else np.ones(green_raw.shape, dtype=bool)
            target_crs = reference.crs

        with ThreadPoolExecutor(max_workers=4) as executor:
            bands = dict(executor.map(
                lambda key: (
                    key,
                    self._read_aligned_band(assets[key], green.shape, output_transform, target_crs),
                ),
                ("red", "rededge1", "nir", "swir16"),
            ))
        valid = inside_polygon & green_valid & water
        valid &= np.isfinite(green)
        for array in bands.values():
            valid &= np.isfinite(array)
        valid &= (green + bands["nir"]) != 0
        valid &= (green + bands["swir16"]) != 0
        valid &= (bands["rededge1"] + bands["red"]) != 0
        valid_count = int(np.count_nonzero(valid))
        if valid_count < MIN_VALID_PIXELS:
            return None

        ndwi = (green[valid] - bands["nir"][valid]) / (green[valid] + bands["nir"][valid])
        mndwi = (green[valid] - bands["swir16"][valid]) / (green[valid] + bands["swir16"][valid])
        ndci = (bands["rededge1"][valid] - bands["red"][valid]) / (
            bands["rededge1"][valid] + bands["red"][valid]
        )
        acquired = str((item.get("properties") or {}).get("datetime", ""))
        if not acquired:
            return None

        return {
            "datetime": acquired,
            "scene_id": str(item.get("id", "")),
            "cloud_cover_pct": round(_scene_cloud_percent(item), 3),
            "valid_pixel_count": valid_count,
            "polygon_pixel_count": int(np.count_nonzero(inside_polygon)),
            "pixel_size_m": round(pixel_size_m, 2),
            "water_pixel_fraction": round(float(np.count_nonzero(water & inside_polygon)) / max(
                1, int(np.count_nonzero(inside_polygon))
            ), 4),
            "ndwi": {"value": round(float(np.mean(ndwi)), 6), "source_type": "RETRIEVED", "unit": "index"},
            "mndwi": {"value": round(float(np.mean(mndwi)), 6), "source_type": "RETRIEVED", "unit": "index"},
            "ndci": {"value": round(float(np.mean(ndci)), 6), "source_type": "RETRIEVED", "unit": "index"},
            "chlorophyll_a": {
                "value": None,
                "source_type": "UNAVAILABLE",
                "reason": "No lake-specific validated concentration calibration is configured.",
            },
            "turbidity": {
                "value": None,
                "source_type": "UNAVAILABLE",
                "reason": "No lake-specific validated concentration calibration is configured.",
            },
        }

    def verify_candidate(self, candidate_id: str) -> Dict[str, Any]:
        candidate = self.get_candidate(candidate_id)
        if candidate is None:
            raise KeyError("Water-body candidate expired; search or browse again before checking coverage")
        geometry = candidate.get("geometry")
        if not isinstance(geometry, dict) or geometry.get("type") not in {"Polygon", "MultiPolygon"}:
            result = {
                "candidate_id": candidate_id,
                "eligible": False,
                "reasons": ["A mapped water-body boundary is unavailable."],
                "coverage": {"history": False, "sentinel2_imagery": False, "metrics": False, "ml_model": False},
                "observations": [],
                "forecast": None,
            }
            with self._lock:
                self._verified[candidate_id] = (time.monotonic(), result)
            return result

        bbox = _geometry_bbox(geometry)
        scenes = self._monthly_scene_sample(self._search_scenes(bbox))
        observations = []
        warnings = []
        with ThreadPoolExecutor(max_workers=4) as executor:
            futures = {
                executor.submit(self._extract_observation, scene, geometry): scene
                for scene in scenes
            }
            for future in as_completed(futures):
                scene = futures[future]
                try:
                    observation = future.result()
                except (RasterioError, requests.RequestException, ValueError) as exc:
                    warnings.append({"scene_id": scene.get("id"), "message": str(exc)})
                    continue
                if observation is not None:
                    observations.append(observation)

        observations.sort(key=lambda item: item["datetime"])
        span_days = 0
        if len(observations) > 1:
            first = datetime.fromisoformat(observations[0]["datetime"].replace("Z", "+00:00"))
            last = datetime.fromisoformat(observations[-1]["datetime"].replace("Z", "+00:00"))
            span_days = (last - first).days
        forecast = train_index_forecast(observations)
        latest_date = (
            datetime.fromisoformat(observations[-1]["datetime"].replace("Z", "+00:00"))
            if observations else None
        )
        recent_imagery = latest_date is not None and (datetime.now(timezone.utc) - latest_date).days <= 180
        has_history = len(observations) >= MIN_HISTORY_OBSERVATIONS and span_days >= MIN_HISTORY_SPAN_DAYS
        has_metrics = bool(observations) and all(
            observation["valid_pixel_count"] >= MIN_VALID_PIXELS for observation in observations
        )
        reasons = []
        if not recent_imagery:
            reasons.append("No recent cloud- and water-masked Sentinel-2 pixels were retrieved.")
        if not has_history:
            reasons.append(
                f"Requires at least {MIN_HISTORY_OBSERVATIONS} valid monthly observations spanning "
                f"{MIN_HISTORY_SPAN_DAYS} days; retrieved {len(observations)} over {span_days} days."
            )
        if not has_metrics:
            reasons.append("No usable Sentinel-2 spectral metrics were retrieved.")
        if forecast is None:
            reasons.append("Insufficient historical observations for a validated time-ordered ML estimate.")

        result = {
            "candidate_id": candidate_id,
            "eligible": recent_imagery and has_history and has_metrics and forecast is not None,
            "reasons": reasons,
            "coverage": {
                "history": has_history,
                "sentinel2_imagery": recent_imagery,
                "metrics": has_metrics,
                "ml_model": forecast is not None,
                "chlorophyll_a": False,
                "turbidity": False,
            },
            "observation_count": len(observations),
            "history_span_days": span_days,
            "observations": observations,
            "forecast": forecast,
            "warnings": warnings,
            "source": {
                "imagery": "Element 84 Earth Search Sentinel-2 L2A COG",
                "history": f"Sentinel-2 L2A scenes over the previous {HISTORY_DAYS} days",
                "quality_mask": "Sentinel-2 Scene Classification Layer water class (SCL=6)",
            },
            "updated_at": datetime.now(timezone.utc).isoformat(),
        }
        with self._lock:
            self._verified[candidate_id] = (time.monotonic(), result)
        return result


lake_catalog_provider = LakeCatalogProvider()
