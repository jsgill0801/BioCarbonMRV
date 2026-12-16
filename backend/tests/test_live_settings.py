import unittest
from datetime import datetime, timedelta, timezone
from unittest.mock import MagicMock, patch

from fastapi.testclient import TestClient

from app.core.config import settings
from app.data.pipeline import environmental_pipeline
from app.data.providers.copernicus_s2 import copernicus_s2_provider
from app.data.providers.live_weather import live_weather_provider
from app.data.providers.local_ponds import local_ponds_provider
from app.main import app


class TestLiveSettingsAndProviders(unittest.TestCase):

    def setUp(self):
        self._orig = settings.get_live_settings()
        live_weather_provider.clear_cache()
        copernicus_s2_provider.clear_cache()
        local_ponds_provider.clear_cache()

    def tearDown(self):
        settings.update_live_settings(**self._orig)
        live_weather_provider.clear_cache()
        copernicus_s2_provider.clear_cache()
        local_ponds_provider.clear_cache()

    def test_live_weather_provider_success_and_cache(self):
        mock_resp = MagicMock()
        mock_resp.raise_for_status.return_value = None
        mock_resp.json.return_value = {
            "latitude": 23.21,
            "longitude": 72.63,
            "current": {
                "time": "2026-11-27T15:45",
                "temperature_2m": 26.8,
                "relative_humidity_2m": 54.0,
                "rain": 0.0,
                "shortwave_radiation": 0.0,
            },
        }

        with patch("app.data.providers.live_weather.requests.get", return_value=mock_resp) as mock_get:
            settings.update_live_settings(data_mode="LIVE", live_weather_enabled=True)
            ctx1 = environmental_pipeline.get_environmental_context()
            ctx2 = environmental_pipeline.get_environmental_context()

            self.assertEqual(mock_get.call_count, 1)
            self.assertEqual(ctx1["source"], "OPEN_METEO_LIVE")
            self.assertTrue(ctx1["is_live"])
            self.assertFalse(ctx1["fallback_active"])
            self.assertEqual(ctx1["timestamp"], "2026-11-27T15:45:00Z")
            self.assertEqual(ctx1["parameters"]["temperature"]["value"], 26.8)
            self.assertEqual(ctx2["parameters"]["relative_humidity"]["value"], 54.0)

    def test_historical_mode_and_old_target_dt_use_nwdp(self):
        settings.update_live_settings(data_mode="HISTORICAL")
        ctx_hist = environmental_pipeline.get_environmental_context()
        self.assertEqual(ctx_hist["source"], "NWDP")
        self.assertFalse(ctx_hist["is_live"])

        settings.update_live_settings(data_mode="LIVE")
        old_dt = datetime.now(timezone.utc) - timedelta(days=10)
        with patch("app.data.providers.live_weather.requests.get") as mock_get:
            ctx_old = environmental_pipeline.get_environmental_context(target_dt=old_dt)
            mock_get.assert_not_called()
            self.assertEqual(ctx_old["source"], "NWDP")
            self.assertFalse(ctx_old["is_live"])

    def test_copernicus_live_stac_metadata_and_fallback(self):
        mock_resp = MagicMock()
        mock_resp.raise_for_status.return_value = None
        mock_resp.json.return_value = {
            "features": [
                {
                    "id": "S2A_MSIL2A_20261124T053641_N0511_R105_T43QDA_20261124T090000",
                    "properties": {
                        "datetime": "2026-11-24T05:36:41Z",
                        "eo:cloud_cover": 3.4,
                        "view:sun_elevation": 44.2,
                        "grid:code": "MGRS-43QDA",
                    },
                }
            ]
        }

        with patch("app.data.providers.copernicus_s2.requests.post", return_value=mock_resp):
            settings.update_live_settings(data_mode="LIVE", live_satellite_enabled=True)
            obs = copernicus_s2_provider.get_latest_observation()
            self.assertTrue(obs["is_live_metadata"])
            self.assertEqual(obs["metadata_source"], "COPERNICUS_STAC_LIVE")
            self.assertEqual(obs["acquisition_date"], "2026-11-24T05:36:41Z")
            self.assertEqual(obs["tile_id"], "T43QDA")

        with patch("app.data.providers.copernicus_s2.requests.post", side_effect=RuntimeError("offline")):
            obs_fb = copernicus_s2_provider.get_latest_observation(force_refresh=True)
            self.assertFalse(obs_fb["is_live_metadata"])
            self.assertEqual(obs_fb["metadata_source"], "LOCAL_ARCHIVE_CATALOG")

    def test_live_settings_endpoints(self):
        with TestClient(app) as client:
            try:
                res_get = client.get("/api/v1/settings/live")
                self.assertEqual(res_get.status_code, 200)
                self.assertIn("data_mode", res_get.json())

                res_put = client.put(
                    "/api/v1/settings/live",
                    json={
                        "data_mode": "HISTORICAL",
                        "aoi_lat": 23.02,
                        "aoi_lon": 70.13,
                    },
                )
                self.assertEqual(res_put.status_code, 200)
                body = res_put.json()
                self.assertEqual(body["data_mode"], "HISTORICAL")
                self.assertAlmostEqual(body["aoi_lat"], 23.02)
                self.assertNotIn("telemetry_interval_seconds", body)

                res_refresh = client.post("/api/v1/settings/live/refresh")
                self.assertEqual(res_refresh.status_code, 200)
                self.assertEqual(res_refresh.json()["status"], "refreshed")

                res_local = client.get("/api/v1/ponds/discover/local")
                self.assertEqual(res_local.status_code, 200)
                self.assertIn("ponds", res_local.json())

                res_city = client.get("/api/v1/locations/search?q=Surat")
                self.assertEqual(res_city.status_code, 200)
                self.assertTrue(len(res_city.json()["results"]) >= 1)
                self.assertEqual(res_city.json()["results"][0]["name"], "Surat")
            finally:
                client.put("/api/v1/settings/live", json=self._orig)

    def test_local_ponds_discovery_and_fallback(self):
        mock_resp = MagicMock()
        mock_resp.raise_for_status.return_value = None
        mock_resp.json.return_value = {
            "elements": [
                {
                    "type": "way",
                    "id": 1001,
                    "center": {"lat": 23.227, "lon": 72.622},
                    "bounds": {"minlat": 23.226, "minlon": 72.621, "maxlat": 23.228, "maxlon": 72.623},
                    "geometry": [
                        {"lat": 23.226, "lon": 72.621},
                        {"lat": 23.226, "lon": 72.623},
                        {"lat": 23.228, "lon": 72.623},
                        {"lat": 23.228, "lon": 72.621},
                    ],
                    "tags": {"natural": "water", "water": "lake", "name": "Vavol Lake"},
                },
                {
                    "type": "way",
                    "id": 1002,
                    "center": {"lat": 23.188, "lon": 72.628},
                    "bounds": {"minlat": 23.187, "minlon": 72.627, "maxlat": 23.189, "maxlon": 72.629},
                    "geometry": [
                        {"lat": 23.187, "lon": 72.627},
                        {"lat": 23.187, "lon": 72.629},
                        {"lat": 23.189, "lon": 72.629},
                        {"lat": 23.189, "lon": 72.627},
                    ],
                    "tags": {"natural": "water", "water": "pond", "name": "Lotus Pond"},
                },
                {
                    "type": "way",
                    "id": 1003,
                    "center": {"lat": 23.200, "lon": 72.640},
                    "tags": {"natural": "water", "water": "river", "name": "Sabarmati River"},
                },
            ]
        }

        with patch("app.data.providers.local_ponds.requests.post", return_value=mock_resp):
            settings.update_live_settings(data_mode="LIVE")
            discovered = local_ponds_provider.discover_nearby_ponds(23.21, 72.63, limit=6, force_refresh=True)
            self.assertEqual(len(discovered), 2)
            self.assertEqual(discovered[0]["source"], "OSM_OVERPASS_LIVE")
            self.assertEqual(discovered[0]["name"], "Vavol Lake")
            self.assertEqual(len(discovered[0]["polygon"]), 5)

        with patch("app.data.providers.local_ponds.requests.post", side_effect=RuntimeError("offline")):
            with self.assertRaises(RuntimeError):
                local_ponds_provider.discover_nearby_ponds(23.21, 72.63, limit=6, force_refresh=True)


if __name__ == "__main__":
    unittest.main()
