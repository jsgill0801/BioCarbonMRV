import logging
import math
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from threading import RLock
from typing import Any, Dict, List, Optional, Tuple

import requests

from app.core.config import settings
from app.data.spatial import haversine_distance

logger = logging.getLogger("local_ponds_provider")


class LocalPondsProvider:
    """
    Real-time local pond & surface water body discovery using OpenStreetMap Overpass API.
    Finds actual nearby ponds, lakes, reservoirs, and aquaculture basins around the configured AOI,
    computes their real distance, surface area (ha), center coordinates, and polygon boundaries.
    """

    OVERPASS_ENDPOINTS = [
        "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
        "https://overpass-api.de/api/interpreter",
        "https://overpass.kumi.systems/api/interpreter",
    ]

    def __init__(self) -> None:
        self._lock = RLock()
        self._cache: Dict[Tuple[float, float, int], Tuple[float, List[Dict[str, Any]]]] = {}

    def clear_cache(self) -> None:
        with self._lock:
            self._cache.clear()

    @staticmethod
    def _estimate_polygon_area_ha(coords: List[List[float]]) -> float:
        """
        Estimates polygon area in hectares from [lon, lat] ring coordinates using planar projection.
        """
        if len(coords) < 4:
            return 0.0
        avg_lat_rad = math.radians(sum(c[1] for c in coords) / len(coords))
        m_per_deg_lat = 111132.92
        m_per_deg_lon = 111412.84 * math.cos(avg_lat_rad)

        area_m2 = 0.0
        n = len(coords)
        for i in range(n):
            x1, y1 = coords[i][0] * m_per_deg_lon, coords[i][1] * m_per_deg_lat
            x2, y2 = coords[(i + 1) % n][0] * m_per_deg_lon, coords[(i + 1) % n][1] * m_per_deg_lat
            area_m2 += (x1 * y2) - (x2 * y1)
        area_ha = abs(area_m2) * 0.5 / 10000.0
        return round(max(0.0, area_ha), 2)

    @staticmethod
    def _box_polygon(lat: float, lon: float, dlat: float = 0.0009, dlon: float = 0.0011) -> List[List[float]]:
        return [
            [round(lon - dlon, 6), round(lat + dlat, 6)],
            [round(lon + dlon, 6), round(lat + dlat, 6)],
            [round(lon + dlon, 6), round(lat - dlat, 6)],
            [round(lon - dlon, 6), round(lat - dlat, 6)],
            [round(lon - dlon, 6), round(lat + dlat, 6)],
        ]

    def _query_single_endpoint(self, endpoint: str, query: str) -> List[Dict[str, Any]]:
        headers = {"User-Agent": "BioCarbonMRV/1.0 (https://github.com/biocarbon-mrv)"}
        resp = requests.post(
            endpoint,
            data={"data": query},
            headers=headers,
            timeout=11.0,
        )
        resp.raise_for_status()
        return resp.json().get("elements") or []

    def _query_overpass(self, lat: float, lon: float, radius_m: int) -> List[Dict[str, Any]]:
        dlat = radius_m / 111132.0
        dlon = radius_m / max(1.0, 111320.0 * math.cos(math.radians(lat)))
        bbox = f"{lat - dlat:.5f},{lon - dlon:.5f},{lat + dlat:.5f},{lon + dlon:.5f}"
        query = f'[out:json][timeout:25];way["natural"="water"]({bbox});out geom tags;'
        last_err: Optional[Exception] = None
        executor = ThreadPoolExecutor(max_workers=len(self.OVERPASS_ENDPOINTS))
        futures = {
            executor.submit(self._query_single_endpoint, ep, query): ep
            for ep in self.OVERPASS_ENDPOINTS
        }
        try:
            for fut in as_completed(futures, timeout=12.0):
                ep = futures[fut]
                try:
                    elements = fut.result()
                    if elements:
                        return elements
                except Exception as exc:
                    logger.warning("Overpass endpoint %s failed: %s", ep, exc)
                    last_err = exc
        finally:
            executor.shutdown(wait=False, cancel_futures=True)
        if last_err:
            raise last_err
        return []

    def _parse_elements(
        self,
        elements: List[Dict[str, Any]],
        aoi_lat: float,
        aoi_lon: float,
        limit: int = 50,
    ) -> List[Dict[str, Any]]:
        candidates: List[Dict[str, Any]] = []
        seen_names = set()

        for el in elements:
            tags = el.get("tags") or {}
            water_tag = str(tags.get("water") or tags.get("landuse") or tags.get("natural") or "pond").lower()
            # Skip linear river/stream/canal ways when looking for discrete ponds/lakes/basins
            if water_tag in ("river", "stream", "canal", "drain", "ditch"):
                continue

            geom = el.get("geometry")
            bounds = el.get("bounds")
            center = el.get("center")

            polygon: Optional[List[List[float]]] = None
            c_lat: Optional[float] = None
            c_lon: Optional[float] = None

            if isinstance(geom, list) and len(geom) >= 3:
                polygon = [[round(float(pt["lon"]), 6), round(float(pt["lat"]), 6)] for pt in geom]
                if polygon[0] != polygon[-1]:
                    polygon.append(polygon[0])
                c_lat = sum(pt[1] for pt in polygon[:-1]) / max(1, len(polygon) - 1)
                c_lon = sum(pt[0] for pt in polygon[:-1]) / max(1, len(polygon) - 1)
            if c_lat is None or c_lon is None or polygon is None:
                continue

            raw_name = tags.get("name:en") or tags.get("name")
            if raw_name:
                name = str(raw_name).strip()
            else:
                name = f"Local {water_tag.title()} #{str(el.get('id', ''))[-4:]}"

            dedupe_key = (name.lower(), round(c_lat, 3), round(c_lon, 3))
            if dedupe_key in seen_names:
                continue
            seen_names.add(dedupe_key)

            dist_km = haversine_distance(aoi_lat, aoi_lon, c_lat, c_lon)
            area_ha = self._estimate_polygon_area_ha(polygon)

            # Prefer named ponds/lakes/reservoirs/basins close to AOI
            priority_bonus = 0 if raw_name else 1
            candidates.append({
                "osm_id": f"{el.get('type', 'way')}/{el.get('id')}",
                "name": name,
                "water_type": water_tag,
                "latitude": round(c_lat, 6),
                "longitude": round(c_lon, 6),
                "distance_km": dist_km,
                "area": area_ha,
                "polygon": polygon,
                "source": "OSM_OVERPASS_LIVE",
                "_sort_key": (priority_bonus, dist_km),
            })

        candidates.sort(key=lambda item: item["_sort_key"])
        selected = candidates[:limit]
        for item in selected:
            item.pop("_sort_key", None)
        return selected

    def discover_nearby_ponds(
        self,
        aoi_lat: Optional[float] = None,
        aoi_lon: Optional[float] = None,
        radius_m: int = 15000,
        limit: int = 50,
        force_refresh: bool = False,
    ) -> List[Dict[str, Any]]:
        lat = settings.AOI_LAT if aoi_lat is None else float(aoi_lat)
        lon = settings.AOI_LON if aoi_lon is None else float(aoi_lon)

        if settings.DATA_MODE != "LIVE":
            return []

        key = (round(lat, 3), round(lon, 3), radius_m)
        now_mono = time.monotonic()

        with self._lock:
            if not force_refresh and key in self._cache:
                cached_at, cached_ponds = self._cache[key]
                if (now_mono - cached_at) < settings.LIVE_SATELLITE_CACHE_SECONDS:
                    return [dict(p) for p in cached_ponds]

        try:
            elements = self._query_overpass(lat, lon, radius_m)
            ponds = self._parse_elements(elements, lat, lon, limit=limit)
            if not ponds:
                return []

            with self._lock:
                self._cache[key] = (now_mono, [dict(p) for p in ponds])
            logger.info("Discovered %d live local ponds near (%.4f, %.4f) via Overpass API.", len(ponds), lat, lon)
            return ponds
        except Exception as exc:
            logger.warning("Overpass local water-body discovery failed: %s", exc)
            raise RuntimeError("OpenStreetMap water-body discovery is temporarily unavailable") from exc


local_ponds_provider = LocalPondsProvider()
