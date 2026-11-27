import os
from pathlib import Path
from threading import RLock
from typing import Any, Dict, Optional

BASE_DIR = Path(__file__).resolve().parent.parent.parent
DEFAULT_DB_PATH = BASE_DIR / "algae_mrv.db"


class Settings:
    PROJECT_NAME: str = "Algae Carbon Intelligence"
    PROJECT_VERSION: str = "1.0.0"
    API_V1_STR: str = "/api/v1"

    # Database
    DATABASE_URL: str = os.getenv("DATABASE_URL", f"sqlite:///{DEFAULT_DB_PATH}")

    # Live Data & AOI Configuration
    DATA_MODE: str = os.getenv("DATA_MODE", "LIVE").upper()
    AOI_LAT: float = float(os.getenv("AOI_LAT", "23.2100"))
    AOI_LON: float = float(os.getenv("AOI_LON", "72.6300"))
    LIVE_WEATHER_ENABLED: bool = os.getenv("LIVE_WEATHER_ENABLED", "true").lower() == "true"
    LIVE_WEATHER_CACHE_SECONDS: int = int(os.getenv("LIVE_WEATHER_CACHE_SECONDS", "300"))
    LIVE_SATELLITE_ENABLED: bool = os.getenv("LIVE_SATELLITE_ENABLED", "true").lower() == "true"
    LIVE_SATELLITE_CACHE_SECONDS: int = int(os.getenv("LIVE_SATELLITE_CACHE_SECONDS", "1800"))
    TELEMETRY_INTERVAL_SECONDS: float = float(os.getenv("TELEMETRY_INTERVAL_SECONDS", "3.5"))
    EXTERNAL_API_TIMEOUT_SECONDS: float = float(os.getenv("EXTERNAL_API_TIMEOUT_SECONDS", "6.0"))

    # MRV Carbon Parameters
    # Default dry biomass carbon fraction (kg Carbon / kg Biomass)
    CARBON_FRACTION: float = 0.50
    # CO2 molecular weight ratio (44 / 12 = ~3.667)
    CO2_TO_CARBON_RATIO: float = 44.0 / 12.0

    # Fusion Weights
    DEFAULT_WEIGHT_SENSOR: float = 0.40
    DEFAULT_WEIGHT_IMAGE: float = 0.30
    DEFAULT_WEIGHT_ML: float = 0.30

    # Anomaly Thresholds
    PH_MIN: float = 7.5
    PH_MAX: float = 9.0
    TEMP_MIN: float = 24.0
    TEMP_MAX: float = 32.0
    DO_MIN: float = 4.5  # mg/L
    BIOMASS_DROP_WARNING_PCT: float = 15.0  # % drop
    BIOMASS_DROP_CRITICAL_PCT: float = 30.0  # % drop

    def __init__(self) -> None:
        self._lock = RLock()
        if self.DATA_MODE not in ("LIVE", "HISTORICAL"):
            self.DATA_MODE = "LIVE"

    def get_live_settings(self) -> Dict[str, Any]:
        with self._lock:
            return {
                "data_mode": self.DATA_MODE,
                "aoi_lat": self.AOI_LAT,
                "aoi_lon": self.AOI_LON,
                "live_weather_enabled": self.LIVE_WEATHER_ENABLED,
                "live_weather_cache_seconds": self.LIVE_WEATHER_CACHE_SECONDS,
                "live_satellite_enabled": self.LIVE_SATELLITE_ENABLED,
                "live_satellite_cache_seconds": self.LIVE_SATELLITE_CACHE_SECONDS,
                "telemetry_interval_seconds": self.TELEMETRY_INTERVAL_SECONDS,
                "external_api_timeout_seconds": self.EXTERNAL_API_TIMEOUT_SECONDS,
            }

    def update_live_settings(
        self,
        data_mode: Optional[str] = None,
        aoi_lat: Optional[float] = None,
        aoi_lon: Optional[float] = None,
        live_weather_enabled: Optional[bool] = None,
        live_weather_cache_seconds: Optional[int] = None,
        live_satellite_enabled: Optional[bool] = None,
        live_satellite_cache_seconds: Optional[int] = None,
        telemetry_interval_seconds: Optional[float] = None,
        external_api_timeout_seconds: Optional[float] = None,
    ) -> Dict[str, Any]:
        with self._lock:
            if data_mode is not None:
                normalized = data_mode.strip().upper()
                if normalized not in ("LIVE", "HISTORICAL"):
                    raise ValueError("data_mode must be 'LIVE' or 'HISTORICAL'")
                self.DATA_MODE = normalized
            if aoi_lat is not None:
                self.AOI_LAT = float(aoi_lat)
            if aoi_lon is not None:
                self.AOI_LON = float(aoi_lon)
            if live_weather_enabled is not None:
                self.LIVE_WEATHER_ENABLED = bool(live_weather_enabled)
            if live_weather_cache_seconds is not None:
                self.LIVE_WEATHER_CACHE_SECONDS = max(10, int(live_weather_cache_seconds))
            if live_satellite_enabled is not None:
                self.LIVE_SATELLITE_ENABLED = bool(live_satellite_enabled)
            if live_satellite_cache_seconds is not None:
                self.LIVE_SATELLITE_CACHE_SECONDS = max(30, int(live_satellite_cache_seconds))
            if telemetry_interval_seconds is not None:
                self.TELEMETRY_INTERVAL_SECONDS = max(1.0, float(telemetry_interval_seconds))
            if external_api_timeout_seconds is not None:
                self.EXTERNAL_API_TIMEOUT_SECONDS = max(1.0, float(external_api_timeout_seconds))
            return self.get_live_settings()


settings = Settings()


