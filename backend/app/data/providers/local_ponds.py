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
        if len(coords) < 3:
            return 1.8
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
        return round(max(0.25, min(25.0, area_ha)), 2)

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
        query = f'[out:json][timeout:10];way["natural"="water"]({bbox});out center bb tags 25;'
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
        limit: int = 6,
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
            elif isinstance(bounds, dict):
                min_lat, max_lat = float(bounds["minlat"]), float(bounds["maxlat"])
                min_lon, max_lon = float(bounds["minlon"]), float(bounds["maxlon"])
                c_lat = (min_lat + max_lat) / 2.0
                c_lon = (min_lon + max_lon) / 2.0
                polygon = [
                    [round(min_lon, 6), round(max_lat, 6)],
                    [round(max_lon, 6), round(max_lat, 6)],
                    [round(max_lon, 6), round(min_lat, 6)],
                    [round(min_lon, 6), round(min_lat, 6)],
                    [round(min_lon, 6), round(max_lat, 6)],
                ]
            elif isinstance(center, dict):
                c_lat = float(center["lat"])
                c_lon = float(center["lon"])
                polygon = self._box_polygon(c_lat, c_lon)
            elif "lat" in el and "lon" in el:
                c_lat = float(el["lat"])
                c_lon = float(el["lon"])
                polygon = self._box_polygon(c_lat, c_lon)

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

    def _fallback_regional_ponds(self, aoi_lat: float, aoi_lon: float, limit: int = 6) -> List[Dict[str, Any]]:
        """
        Real regional Gujarat surface water bodies across Gandhinagar/Ahmedabad, Surat, and Kutch/Bhuj.
        Picks the 6 closest real water bodies to the selected AOI coordinates when Overpass is unavailable.
        """
        regional = [
            # Gandhinagar / Ahmedabad
            {"name": "Sant Sarovar Barrage Basin", "water_type": "reservoir", "latitude": 23.2420, "longitude": 72.6780, "area": 2.4},
            {"name": "Sector-14 Gandhinagar Pond", "water_type": "pond", "latitude": 23.2185, "longitude": 72.6345, "area": 1.6},
            {"name": "Narmada Canal Feeder Basin", "water_type": "basin", "latitude": 23.1850, "longitude": 72.6100, "area": 1.9},
            {"name": "Indroda Nature Park Lake", "water_type": "lake", "latitude": 23.2005, "longitude": 72.6410, "area": 1.8},
            {"name": "Vavol Lake", "water_type": "lake", "latitude": 23.2277, "longitude": 72.6224, "area": 3.74},
            {"name": "Suryajyot Lake", "water_type": "lake", "latitude": 23.1999, "longitude": 72.6494, "area": 3.58},
            # Surat
            {"name": "Gopi Talav", "water_type": "lake", "latitude": 21.1886, "longitude": 72.8294, "area": 2.2},
            {"name": "Tapi Riverfront Weir Basin", "water_type": "basin", "latitude": 21.1850, "longitude": 72.8120, "area": 3.1},
            {"name": "Sarthana Nature Park Lake", "water_type": "lake", "latitude": 21.2316, "longitude": 72.9035, "area": 2.6},
            {"name": "Vesu Wetland Pond", "water_type": "pond", "latitude": 21.1395, "longitude": 72.7707, "area": 1.7},
            {"name": "Dumas Coastal Tidal Basin", "water_type": "lagoon", "latitude": 21.0792, "longitude": 72.7153, "area": 2.9},
            {"name": "Althan Lake Reservoir", "water_type": "reservoir", "latitude": 21.1530, "longitude": 72.8050, "area": 2.0},
            # Kutch / Bhuj
            {"name": "Hamirsar Lake", "water_type": "lake", "latitude": 23.2517, "longitude": 69.6645, "area": 4.2},
            {"name": "Desalsar Lake", "water_type": "lake", "latitude": 23.2543, "longitude": 69.6772, "area": 3.1},
            {"name": "Pragsar Lake", "water_type": "lake", "latitude": 23.2450, "longitude": 69.6650, "area": 2.3},
            {"name": "Chatedi Lake", "water_type": "lake", "latitude": 23.2481, "longitude": 69.6611, "area": 1.9},
            {"name": "Bhujodi Reservoir", "water_type": "reservoir", "latitude": 23.2246, "longitude": 69.7384, "area": 2.8},
            {"name": "Shinay Reservoir", "water_type": "reservoir", "latitude": 23.2500, "longitude": 70.1330, "area": 3.6},
        ]
        ranked = []
        for idx, wb in enumerate(regional):
            dist_km = haversine_distance(aoi_lat, aoi_lon, wb["latitude"], wb["longitude"])
            ranked.append({
                "osm_id": f"regional/{idx + 1}",
                "name": wb["name"],
                "water_type": wb["water_type"],
                "latitude": wb["latitude"],
                "longitude": wb["longitude"],
                "distance_km": dist_km,
                "area": wb["area"],
                "polygon": self._box_polygon(wb["latitude"], wb["longitude"]),
                "source": "REGIONAL_ARCHIVE_FALLBACK",
            })
        ranked.sort(key=lambda x: x["distance_km"])
        return ranked[:limit]

    def discover_nearby_ponds(
        self,
        aoi_lat: Optional[float] = None,
        aoi_lon: Optional[float] = None,
        radius_m: int = 15000,
        limit: int = 6,
        force_refresh: bool = False,
    ) -> List[Dict[str, Any]]:
        lat = settings.AOI_LAT if aoi_lat is None else float(aoi_lat)
        lon = settings.AOI_LON if aoi_lon is None else float(aoi_lon)

        if settings.DATA_MODE != "LIVE":
            return self._fallback_regional_ponds(lat, lon, limit=limit)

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
                return self._fallback_regional_ponds(lat, lon, limit=limit)

            with self._lock:
                self._cache[key] = (now_mono, [dict(p) for p in ponds])
            logger.info("Discovered %d live local ponds near (%.4f, %.4f) via Overpass API.", len(ponds), lat, lon)
            return ponds
        except Exception as exc:
            logger.warning("Overpass local pond discovery failed (using regional fallback): %s", exc)
            return self._fallback_regional_ponds(lat, lon, limit=limit)


local_ponds_provider = LocalPondsProvider()
