import logging
import time
from datetime import datetime, timezone
from threading import RLock
from typing import Any, Dict, Optional, Tuple

import requests

from app.core.config import settings

logger = logging.getLogger("live_weather_provider")


class LiveWeatherProvider:
    """
    Keyless live weather provider backed by Open-Meteo Forecast API.
    Fetches current temperature, shortwave solar radiation, rainfall, and relative humidity
    for the configured AOI coordinates with in-memory TTL caching.
    """

    def __init__(self, endpoint: str = "https://api.open-meteo.com/v1/forecast") -> None:
        self.endpoint = endpoint
        self._lock = RLock()
        self._cache: Dict[Tuple[float, float], Tuple[float, Dict[str, Any]]] = {}

    def clear_cache(self) -> None:
        with self._lock:
            self._cache.clear()

    def get_current_weather(
        self,
        lat: float,
        lon: float,
        force_refresh: bool = False,
    ) -> Optional[Dict[str, Any]]:
        key = (round(float(lat), 3), round(float(lon), 3))
        now_mono = time.monotonic()

        with self._lock:
            if not force_refresh and key in self._cache:
                cached_at, cached_payload = self._cache[key]
                if (now_mono - cached_at) < settings.LIVE_WEATHER_CACHE_SECONDS:
                    return dict(cached_payload)

        try:
            resp = requests.get(
                self.endpoint,
                params={
                    "latitude": lat,
                    "longitude": lon,
                    "current": "temperature_2m,relative_humidity_2m,rain,shortwave_radiation",
                    "timezone": "UTC",
                },
                timeout=settings.EXTERNAL_API_TIMEOUT_SECONDS,
            )
            resp.raise_for_status()
            payload = resp.json()
            current = payload.get("current") or {}

            temp_c = current.get("temperature_2m")
            humidity_pct = current.get("relative_humidity_2m")
            rain_mm = current.get("rain")
            solar_wm2 = current.get("shortwave_radiation")
            obs_time = current.get("time")

            if temp_c is None or humidity_pct is None or rain_mm is None or solar_wm2 is None:
                logger.warning("Open-Meteo response missing expected 'current' fields: %s", payload)
                return None

            if obs_time and not str(obs_time).endswith("Z"):
                obs_iso = f"{obs_time}:00Z" if len(str(obs_time)) == 16 else f"{obs_time}Z"
            else:
                obs_iso = str(obs_time or datetime.now(timezone.utc).isoformat())

            result: Dict[str, Any] = {
                "source": "OPEN_METEO_LIVE",
                "is_live": True,
                "timestamp": obs_iso,
                "fetched_at": datetime.now(timezone.utc).isoformat(),
                "latitude": float(payload.get("latitude", lat)),
                "longitude": float(payload.get("longitude", lon)),
                "station_id": "OPEN-METEO-LIVE",
                "station_name": f"Open-Meteo Live Grid ({round(lat, 2)}°N, {round(lon, 2)}°E)",
                "temperature": round(float(temp_c), 2),
                "solar_radiation": round(float(solar_wm2), 2),
                "rainfall": round(float(rain_mm), 2),
                "relative_humidity": round(float(humidity_pct), 2),
            }

            with self._lock:
                self._cache[key] = (now_mono, dict(result))

            return result
        except Exception as exc:
            logger.warning("Live Open-Meteo fetch failed (falling back to NWDP archive): %s", exc)
            return None


live_weather_provider = LiveWeatherProvider()
