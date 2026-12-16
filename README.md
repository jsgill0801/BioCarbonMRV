# BioCarbonMRV

BioCarbonMRV is a web app for finding mapped lakes and other water bodies, checking public Sentinel-2 data coverage, and reviewing the retrieved spectral observations. The catalog is designed to make data provenance and limitations visible rather than infer water-quality or carbon values from uncalibrated imagery.

## What the catalog supports

- Search by water-body name or browse mapped water bodies around the configured location.
- Check whether a mapped boundary has usable Sentinel-2 L2A observations.
- Add a water body to the project only when its coverage check meets the catalog's eligibility criteria; remove it later.
- Review water-masked NDWI, MNDWI, and NDCI values, acquisition dates, pixel counts, and a labelled NDCI forecast.
- Preserve older sensor records in the database while excluding ponds with those records from current evidence.

Catalog eligibility currently requires recent water-masked Sentinel-2 pixels, at least 12 valid observations spanning at least 180 days, usable spectral metrics, and a forecast with time-ordered validation. Eligibility only indicates that these data checks passed; it is not scientific validation of a water-quality or carbon model.

## Data sources and limitations

- **Water-body names and boundaries:** OpenStreetMap through Nominatim and Overpass.
- **Satellite observations:** Sentinel-2 L2A scenes and public cloud-optimized GeoTIFF assets discovered through Element 84 Earth Search. Pixels are filtered using the Sentinel-2 Scene Classification Layer water class (SCL=6).
- **Indices:** NDWI, MNDWI, and NDCI are calculated from the retrieved spectral bands. They are indices, not concentrations.
- **Forecast:** A RandomForest model forecasts NDCI from the catalog's observation history. The UI labels it `MODELLED` and reports time-ordered validation metrics and an uncertainty interval.

The app does **not** currently provide calibrated chlorophyll-a, turbidity, biomass, CO₂, or carbon-credit estimates. It also does not claim that a forecast is independently validated. Those outputs require lake-specific calibration and independent validation data. Historical simulated sensor rows are retained for data preservation, marked as legacy, deactivated, and excluded from current views and predictions.

External sources may be unavailable, incomplete, or rate-limited. A water body with insufficient usable pixels or history will fail the coverage check and cannot be added.

## Run locally

### Backend

Requires Python 3.10+ and a working GDAL-compatible Rasterio wheel for your platform.

```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
python -m uvicorn app.main:app --host 127.0.0.1 --port 8000 --reload
```

The API documentation is available at [http://localhost:8000/docs](http://localhost:8000/docs). The database initializes on startup. It does not seed synthetic ponds or telemetry.

### Frontend

In another terminal:

```powershell
cd frontend
npm install
npm run dev
```

Open the URL printed by Vite (normally [http://localhost:5173](http://localhost:5173)). Configure the API URL through the frontend's existing environment configuration when running the services on different hosts.

### Tests and production build

```powershell
cd backend
python -m pytest tests
```

```powershell
cd frontend
npm run build
```

## Catalog API

Routes are available under both `/api/v1` and `/api`.

| Method | Route | Purpose |
|---|---|---|
| `GET` | `/water-bodies/catalog/search?q=...` | Search mapped water bodies by name |
| `GET` | `/water-bodies/catalog/browse?lat=...&lon=...` | Browse around coordinates |
| `POST` | `/water-bodies/catalog/{candidate_id}/verify` | Retrieve imagery and evaluate coverage |
| `GET` | `/water-bodies/selected?farm_id=ALG-001` | List selected water bodies |
| `PATCH` | `/water-bodies/{candidate_id}/active?farm_id=ALG-001` | Add or remove a verified water body |

Legacy telemetry, synthetic imagery, and uncalibrated biomass/carbon/report endpoints return HTTP `410 Gone`.

## Technology

- **Frontend:** React, TypeScript, Vite, Tailwind CSS, Lucide
- **Backend:** FastAPI, SQLAlchemy, SQLite
- **Satellite processing:** Rasterio, NumPy, Sentinel-2 L2A COGs
- **Forecasting:** scikit-learn RandomForest with time-ordered validation

## Deployment

The repository includes its existing deployment configuration and CI workflows. Deployments require the corresponding GitHub Actions and hosting-provider configuration and credentials.

## License

See [LICENSE](LICENSE).
