import React, { useEffect, useRef, useState } from 'react';
import * as maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import type { Pond } from '../types';
import { MapPin, Plus, Minus, Crosshair, Layers } from 'lucide-react';

interface BioCarbonGISMapProps {
  ponds: Pond[];
  onSelectPond: (pond: Pond) => void;
  selectedPondId?: string;
}

// Default fallback Gujarat Algae Farm Center Coordinates
const defaultFarmCenter: [number, number] = [72.6300, 23.2100];

const buildBoxPolygon = (lon: number, lat: number, dLon = 0.0011, dLat = 0.0009): [number, number][] => [
  [lon - dLon, lat + dLat],
  [lon + dLon, lat + dLat],
  [lon + dLon, lat - dLat],
  [lon - dLon, lat - dLat],
  [lon - dLon, lat + dLat],
];

const buildPondGeoJson = (ponds: Pond[]) => ({
  type: 'FeatureCollection',
  features: ponds
    .filter((p) => typeof p.latitude === 'number' && typeof p.longitude === 'number')
    .map((p) => ({
      type: 'Feature',
      properties: { id: p.pond_id, name: p.name, status: p.status },
      geometry: {
        type: 'Polygon',
        coordinates: [p.polygon && p.polygon.length >= 3 ? p.polygon : buildBoxPolygon(p.longitude!, p.latitude!)],
      },
    })),
});

const SCALE_STEPS_METERS = [10, 25, 50, 100, 250, 500, 1000, 2000, 5000, 10000, 25000, 50000, 100000];
const MIN_MAP_ZOOM = 3;
const DEFAULT_SATELLITE_MAX_ZOOM = 16;
const OSM_MAX_ZOOM = 18;
const ESRI_PROBE_ZOOMS = [18, 17, 16, 15, 14, 13, 12];

let missingZoomListener: ((unavailableZoom: number) => void) | null = null;
let esriProtocolRegistered = false;

const cropParentTileBuffer = async (
  parentBuf: ArrayBuffer,
  dz: number,
  x: number,
  y: number
): Promise<ArrayBuffer> => {
  try {
    const scale = 1 << dz;
    const subX = x % scale;
    const subY = y % scale;
    const blob = new Blob([parentBuf], { type: 'image/jpeg' });
    const bitmap = await createImageBitmap(blob);
    const tileW = bitmap.width;
    const tileH = bitmap.height;
    const sw = tileW / scale;
    const sh = tileH / scale;
    const sx = subX * sw;
    const sy = subY * sh;

    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 256;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      bitmap.close();
      return parentBuf;
    }
    ctx.drawImage(bitmap, sx, sy, sw, sh, 0, 0, 256, 256);
    bitmap.close();

    const outBlob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/jpeg', 0.9)
    );
    return outBlob ? await outBlob.arrayBuffer() : parentBuf;
  } catch {
    return parentBuf;
  }
};

const isEsriTileUnavailable = async (
  z: number,
  y: number,
  x: number,
  buf: ArrayBuffer,
  signal?: AbortSignal
): Promise<boolean> => {
  // Real Esri satellite imagery tiles are typically 8-35 KB; placeholder "Map data not yet available" JPEG is ~2.5 KB
  if (buf.byteLength > 4000) return false;
  try {
    const tmRes = await fetch(
      `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tilemap/${z}/${y}/${x}/1/1?f=json`,
      { signal }
    );
    if (!tmRes.ok) return buf.byteLength < 3000;
    const tm = await tmRes.json();
    return !(Array.isArray(tm?.data) && tm.data[0] === 1);
  } catch {
    return buf.byteLength < 3000;
  }
};

const ensureEsriSafeProtocol = () => {
  if (esriProtocolRegistered) return;
  esriProtocolRegistered = true;

  maplibregl.addProtocol('esri-safe', async (params, abortController) => {
    const match = params.url.match(/^esri-safe:\/\/(\d+)\/(\d+)\/(\d+)/);
    if (!match) {
      throw new Error(`Invalid esri-safe tile URL: ${params.url}`);
    }
    const z = Number(match[1]);
    const y = Number(match[2]);
    const x = Number(match[3]);

    const res = await fetch(
      `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}`,
      { signal: abortController.signal }
    );
    if (!res.ok) {
      throw new Error(`Tile fetch error: ${res.status}`);
    }
    const buf = await res.arrayBuffer();

    const unavailable = await isEsriTileUnavailable(z, y, x, buf, abortController.signal);
    if (!unavailable) {
      return { data: buf };
    }

    // Stop zoom right below this unavailable tile zoom and seamlessly substitute crisp parent imagery
    missingZoomListener?.(z);

    for (let dz = 1; dz <= 4 && z - dz >= MIN_MAP_ZOOM; dz++) {
      const pz = z - dz;
      const px = Math.floor(x / (1 << dz));
      const py = Math.floor(y / (1 << dz));
      const pRes = await fetch(
        `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${pz}/${py}/${px}`,
        { signal: abortController.signal }
      );
      if (!pRes.ok) continue;
      const pBuf = await pRes.arrayBuffer();
      const pUnavailable = await isEsriTileUnavailable(pz, py, px, pBuf, abortController.signal);
      if (!pUnavailable) {
        const cropped = await cropParentTileBuffer(pBuf, dz, x, y);
        return { data: cropped };
      }
    }

    return { data: buf };
  });
};

const latLonToTile = (lat: number, lon: number, zoom: number) => {
  const n = Math.pow(2, zoom);
  const clampedLat = Math.max(-85.0511, Math.min(85.0511, lat));
  const x = Math.floor(((lon + 180) / 360) * n);
  const latRad = (clampedLat * Math.PI) / 180;
  const y = Math.floor(((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n);
  return {
    x: Math.max(0, Math.min(n - 1, x)),
    y: Math.max(0, Math.min(n - 1, y)),
  };
};

const probeEsriMaxZoom = async (lat: number, lon: number, signal?: AbortSignal): Promise<number> => {
  const checks = await Promise.allSettled(
    ESRI_PROBE_ZOOMS.map(async (z) => {
      const { x, y } = latLonToTile(lat, lon, z);
      const startRow = Math.max(0, y - 2);
      const startCol = Math.max(0, x - 3);
      const url = `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tilemap/${z}/${startRow}/${startCol}/7/5?f=json`;
      const res = await fetch(url, { signal });
      if (!res.ok) return null;
      const json = await res.json();
      const hasFullCoverage =
        Array.isArray(json?.data) &&
        json.data.length > 0 &&
        json.data.every((v: number) => v === 1);
      return hasFullCoverage ? z : null;
    })
  );

  for (const res of checks) {
    if (res.status === 'fulfilled' && typeof res.value === 'number') {
      return res.value;
    }
  }
  return 15;
};

const computeScaleLabel = (zoom: number, lat: number): string => {
  const metersPerPx = (156543.03392 * Math.cos((lat * Math.PI) / 180)) / Math.pow(2, zoom);
  const rawMeters = Math.max(10, metersPerPx * 64);
  const bestStep = SCALE_STEPS_METERS.reduce((prev, curr) =>
    Math.abs(curr - rawMeters) < Math.abs(prev - rawMeters) ? curr : prev
  );
  return bestStep >= 1000 ? `${bestStep / 1000} km` : `${bestStep} m`;
};

export const BioCarbonGISMap: React.FC<BioCarbonGISMapProps> = ({
  ponds,
  onSelectPond,
  selectedPondId
}) => {
  const mapContainerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const markersRef = useRef<maplibregl.Marker[]>([]);
  const [mapMode, setMapMode] = useState<'map' | 'satellite' | 'bhuvan' | '3d'>('satellite');
  const [mapLoaded, setMapLoaded] = useState(false);
  const [zoomLevel, setZoomLevel] = useState<number>(12.6);
  const [maxZoomLimit, setMaxZoomLimit] = useState<number>(DEFAULT_SATELLITE_MAX_ZOOM);
  const [scaleLabel, setScaleLabel] = useState<string>(() => computeScaleLabel(12.6, defaultFarmCenter[1]));
  const pondsRef = useRef(ponds);
  const onSelectPondRef = useRef(onSelectPond);
  const lastCenteredSigRef = useRef<string>('');
  const mapModeRef = useRef<'map' | 'satellite' | 'bhuvan' | '3d'>('satellite');
  const maxZoomLimitRef = useRef<number>(DEFAULT_SATELLITE_MAX_ZOOM);
  const lastProbeKeyRef = useRef<string>('');
  const probeAbortRef = useRef<AbortController | null>(null);

  const pondsWithCoords = ponds.filter((p) => typeof p.latitude === 'number' && typeof p.longitude === 'number');
  const farmCenter: [number, number] =
    pondsWithCoords.length > 0
      ? [
          pondsWithCoords.reduce((acc, p) => acc + (p.longitude || 0), 0) / pondsWithCoords.length,
          pondsWithCoords.reduce((acc, p) => acc + (p.latitude || 0), 0) / pondsWithCoords.length,
        ]
      : defaultFarmCenter;
  const totalAreaHa = ponds.reduce((sum, p) => sum + (p.area || 0), 0);

  useEffect(() => {
    pondsRef.current = ponds;
    onSelectPondRef.current = onSelectPond;
  }, [ponds, onSelectPond]);

  // Initialize MapLibre GL Map with authentic real raster basemap tiles
  useEffect(() => {
    if (!mapContainerRef.current) return;

    ensureEsriSafeProtocol();

    const map = new maplibregl.Map({
      container: mapContainerRef.current,
      style: {
        version: 8,
        sources: {
          'satellite-tiles': {
            type: 'raster',
            tiles: [
              'esri-safe://{z}/{y}/{x}'
            ],
            tileSize: 256,
            maxzoom: 18,
            attribution: 'Tiles &copy; Esri &mdash; Source: Esri, Maxar, Earthstar Geographics'
          },
          'satellite-labels': {
            type: 'raster',
            tiles: [
              'https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}'
            ],
            tileSize: 256,
            maxzoom: 16
          },
          'osm-street-tiles': {
            type: 'raster',
            tiles: [
              'https://tile.openstreetmap.org/{z}/{x}/{y}.png'
            ],
            tileSize: 256,
            maxzoom: OSM_MAX_ZOOM,
            attribution: '&copy; OpenStreetMap contributors'
          }
        },
        layers: [
          {
            id: 'satellite-layer',
            type: 'raster',
            source: 'satellite-tiles',
            layout: { visibility: 'visible' }
          },
          {
            id: 'osm-street-layer',
            type: 'raster',
            source: 'osm-street-tiles',
            layout: { visibility: 'none' },
            paint: {
              'raster-brightness-max': 0.88,
              'raster-saturation': -0.15,
              'raster-contrast': 0.1
            }
          },
          {
            id: 'satellite-labels-layer',
            type: 'raster',
            source: 'satellite-labels',
            layout: { visibility: 'visible' }
          }
        ]
      },
      center: defaultFarmCenter,
      zoom: 12.6,
      minZoom: MIN_MAP_ZOOM,
      maxZoom: DEFAULT_SATELLITE_MAX_ZOOM,
      pitch: 0,
      bearing: 0,
      attributionControl: false
    });

    mapRef.current = map;

    const applyMaxZoomLimit = (nextMax: number) => {
      maxZoomLimitRef.current = nextMax;
      setMaxZoomLimit(nextMax);
      map.setMaxZoom(nextMax);
      if (map.getZoom() > nextMax) {
        map.jumpTo({ zoom: nextMax });
      }
    };

    missingZoomListener = (unavailableZoom: number) => {
      if (mapModeRef.current === 'map') return;
      const safeCap = Math.max(MIN_MAP_ZOOM, unavailableZoom - 1);
      if (safeCap < maxZoomLimitRef.current) {
        applyMaxZoomLimit(safeCap);
      }
    };

    const syncZoomAndScale = () => {
      const z = map.getZoom();
      const center = map.getCenter();
      setZoomLevel(Number(z.toFixed(1)));
      setScaleLabel(computeScaleLabel(z, center.lat));
    };

    const updateAvailableMaxZoom = () => {
      if (mapModeRef.current === 'map') {
        lastProbeKeyRef.current = 'osm';
        probeAbortRef.current?.abort();
        applyMaxZoomLimit(OSM_MAX_ZOOM);
        return;
      }

      const center = map.getCenter();
      const probeKey = `${center.lat.toFixed(2)},${center.lng.toFixed(2)}`;
      if (probeKey === lastProbeKeyRef.current) return;
      lastProbeKeyRef.current = probeKey;

      probeAbortRef.current?.abort();
      const controller = new AbortController();
      probeAbortRef.current = controller;

      probeEsriMaxZoom(center.lat, center.lng, controller.signal)
        .then((bestZoom) => {
          if (controller.signal.aborted || mapModeRef.current === 'map') return;
          applyMaxZoomLimit(bestZoom);
        })
        .catch(() => {
          // Keep current safe cap when network probe is aborted or unavailable
        });
    };

    map.on('zoom', syncZoomAndScale);
    map.on('zoomend', updateAvailableMaxZoom);
    map.on('moveend', () => {
      syncZoomAndScale();
      updateAvailableMaxZoom();
    });

    map.on('load', () => {
      setMapLoaded(true);
      syncZoomAndScale();
      updateAvailableMaxZoom();

      // Add ISRO Bhuvan WMS water bodies layer
      map.addSource('bhuvan-wms-source', {
        type: 'raster',
        tiles: [
          'https://bhuvan-vec1.nrsc.gov.in/bhuvan/wms?service=WMS&request=GetMap&layers=basemap:waterbody_DEM&styles=&format=image/png&transparent=true&version=1.1.1&width=256&height=256&srs=EPSG:3857&bbox={bbox-epsg-3857}'
        ],
        tileSize: 256,
        maxzoom: 16
      });

      map.addLayer({
        id: 'bhuvan-wms-layer',
        type: 'raster',
        source: 'bhuvan-wms-source',
        layout: {
          visibility: 'none'
        },
        paint: {
          'raster-opacity': 0.8
        }
      });

      // Add GeoJSON source for discovered local ponds
      map.addSource('raceway-ponds', {
        type: 'geojson',
        data: buildPondGeoJson(pondsRef.current) as any
      });

      // Fill Layer for Pond Polygons
      map.addLayer({
        id: 'ponds-fill',
        type: 'fill',
        source: 'raceway-ponds',
        paint: {
          'fill-color': [
            'match',
            ['get', 'status'],
            'CRITICAL', 'rgba(244, 63, 94, 0.35)',
            'WARNING', 'rgba(245, 158, 11, 0.35)',
            'rgba(132, 169, 72, 0.35)'
          ],
          'fill-opacity': 0.85
        }
      });

      // Line Layer for Pond Boundaries
      map.addLayer({
        id: 'ponds-outline',
        type: 'line',
        source: 'raceway-ponds',
        paint: {
          'line-color': [
            'match',
            ['get', 'status'],
            'CRITICAL', '#f43f5e',
            'WARNING', '#f59e0b',
            '#84a948'
          ],
          'line-width': 2.5
        }
      });

      // Click event on Pond Fill layer
      map.on('click', 'ponds-fill', (e: maplibregl.MapLayerMouseEvent) => {
        if (e.features && e.features.length > 0) {
          const feature = e.features[0];
          const pId = feature.properties?.id;
          const foundPond = pondsRef.current.find((p) => p.pond_id === pId);
          if (foundPond) onSelectPondRef.current(foundPond);
        }
      });

      map.on('mouseenter', 'ponds-fill', () => {
        map.getCanvas().style.cursor = 'pointer';
      });

      map.on('mouseleave', 'ponds-fill', () => {
        map.getCanvas().style.cursor = '';
      });
    });

    // ResizeObserver ensures map dynamically fills the exact 60% viewport
    const resizeObserver = new ResizeObserver(() => {
      map.resize();
    });
    if (mapContainerRef.current) {
      resizeObserver.observe(mapContainerRef.current);
    }

    return () => {
      missingZoomListener = null;
      probeAbortRef.current?.abort();
      resizeObserver.disconnect();
      map.remove();
    };
  }, []);

  // Update GeoJSON polygons & Markers only when pond coordinates/names/statuses or selection change
  const pondGeoSignature = ponds
    .map((p) => `${p.pond_id}:${p.name}:${p.status}:${p.latitude ?? ''}:${p.longitude ?? ''}`)
    .join('|');

  useEffect(() => {
    if (!mapRef.current || !mapLoaded) return;
    const map = mapRef.current;

    const geoSrc = map.getSource('raceway-ponds') as maplibregl.GeoJSONSource | undefined;
    if (geoSrc) {
      geoSrc.setData(buildPondGeoJson(pondsRef.current) as any);
    }

    const coordSig = pondsRef.current
      .map((p) => `${p.latitude ?? ''},${p.longitude ?? ''}`)
      .join('|');
    if (coordSig && coordSig !== lastCenteredSigRef.current && pondsWithCoords.length > 0) {
      lastCenteredSigRef.current = coordSig;
      map.jumpTo({
        center: farmCenter,
        zoom: 12.6,
        pitch: 0,
        bearing: 0,
      });
    }

    // Clear existing markers
    markersRef.current.forEach((m) => m.remove());
    markersRef.current = [];

    pondsRef.current.forEach((pondData) => {
      if (typeof pondData.latitude !== 'number' || typeof pondData.longitude !== 'number') return;
      const status = pondData.status || 'HEALTHY';
      const isSelected = selectedPondId === pondData.pond_id;

      const el = document.createElement('div');
      el.className = `flex items-center space-x-1.5 px-2.5 py-1 rounded-full border text-[10px] font-mono font-bold cursor-pointer transition-transform hover:scale-110 shadow-xl ${
        status === 'CRITICAL'
          ? 'bg-rose-950/95 text-rose-300 border-rose-600'
          : status === 'WARNING'
          ? 'bg-amber-950/95 text-amber-300 border-amber-600'
          : 'bg-[#182313]/95 text-[#d9ed92] border-[#708238]'
      } ${isSelected ? 'ring-2 ring-[#d9ed92] scale-110' : ''}`;

      el.innerHTML = `
        <span class="w-2 h-2 rounded-full ${
          status === 'CRITICAL' ? 'bg-rose-500' : status === 'WARNING' ? 'bg-amber-400' : 'bg-[#84a948]'
        }"></span>
        <span class="max-w-[120px] truncate">${pondData.name}</span>
      `;

      el.addEventListener('click', (e) => {
        e.stopPropagation();
        const latestPond = pondsRef.current.find((p) => p.pond_id === pondData.pond_id);
        if (latestPond) onSelectPondRef.current(latestPond);
      });

      const marker = new maplibregl.Marker({ element: el })
        .setLngLat([pondData.longitude, pondData.latitude])
        .addTo(map);

      markersRef.current.push(marker);
    });
  }, [pondGeoSignature, selectedPondId, mapLoaded]);

  // Handle View Mode Switching (Map, Satellite, Bhuvan, 3D)
  const handleViewModeChange = (mode: 'map' | 'satellite' | 'bhuvan' | '3d') => {
    mapModeRef.current = mode;
    setMapMode(mode);
    if (!mapRef.current) return;
    const map = mapRef.current;

    lastProbeKeyRef.current = '';
    if (mode === 'map') {
      probeAbortRef.current?.abort();
      maxZoomLimitRef.current = OSM_MAX_ZOOM;
      setMaxZoomLimit(OSM_MAX_ZOOM);
      map.setMaxZoom(OSM_MAX_ZOOM);
    } else if (map.getZoom() > maxZoomLimitRef.current) {
      map.setZoom(maxZoomLimitRef.current);
    }

    // Toggle base tile layers
    if (map.getLayer('satellite-layer')) {
      map.setLayoutProperty(
        'satellite-layer',
        'visibility',
        (mode === 'satellite' || mode === '3d' || mode === 'bhuvan') ? 'visible' : 'none'
      );
    }
    if (map.getLayer('satellite-labels-layer')) {
      map.setLayoutProperty(
        'satellite-labels-layer',
        'visibility',
        (mode === 'satellite' || mode === '3d') ? 'visible' : 'none'
      );
    }
    if (map.getLayer('osm-street-layer')) {
      map.setLayoutProperty(
        'osm-street-layer',
        'visibility',
        mode === 'map' ? 'visible' : 'none'
      );
    }

    // Toggle Bhuvan WMS raster layer
    if (map.getLayer('bhuvan-wms-layer')) {
      map.setLayoutProperty(
        'bhuvan-wms-layer',
        'visibility',
        mode === 'bhuvan' ? 'visible' : 'none'
      );
    }

    if (mode === '3d') {
      map.flyTo({
        center: farmCenter,
        zoom: 15.2,
        pitch: 45,
        bearing: -25,
        duration: 1200
      });
    } else if (mode === 'bhuvan') {
      map.flyTo({
        center: farmCenter,
        zoom: 13.0,
        pitch: 0,
        bearing: 0,
        duration: 900
      });
    } else if (mode === 'satellite') {
      map.flyTo({
        center: farmCenter,
        zoom: 12.6,
        pitch: 0,
        bearing: 0,
        duration: 900
      });
    } else {
      map.flyTo({
        center: farmCenter,
        zoom: 12.6,
        pitch: 0,
        bearing: 0,
        duration: 900
      });
    }
  };

  return (
    <div className="relative w-full h-[380px] lg:h-[430px] 2xl:h-[470px] rounded-3xl overflow-hidden border border-[#233318]/90 shadow-2xl bg-[#060a06] flex flex-col justify-between">
      
      {/* MAP CONTAINER FOR MAPLIBRE GL JS */}
      <div ref={mapContainerRef} className="absolute inset-0 z-10 w-full h-full" />

      {/* MAP TOP BAR HEADER OVERLAY */}
      <div className="absolute top-2 left-2 right-2 sm:top-4 sm:left-4 sm:right-4 z-30 flex flex-col sm:flex-row sm:items-center justify-between gap-2 sm:gap-3 pointer-events-none">
        
        {/* Left Location Info Pill */}
        <div className="w-full sm:w-auto min-w-0 bg-[#0a110a]/95 border border-[#233318]/80 px-2.5 sm:px-4 py-2 sm:py-2.5 rounded-2xl shadow-xl flex items-center space-x-2 sm:space-x-3 pointer-events-auto">
          <div className="w-8 h-8 sm:w-9 sm:h-9 shrink-0 rounded-xl bg-[#1c2710] border border-[#708238]/60 flex items-center justify-center shadow-md shadow-[#1c2710]/60">
            <MapPin className="w-4 h-4 text-[#d9ed92]" />
          </div>

          <div className="min-w-0">
            <div className="flex items-center gap-2 min-w-0">
              <h3 className="min-w-0 text-xs sm:text-sm font-extrabold text-white font-sans flex flex-wrap items-center gap-1 sm:gap-2">
                <span>Local Water Bodies & Ponds</span>
                <span className="hidden sm:inline-flex text-[10px] font-mono font-bold bg-[#16220e] text-[#d9ed92] border border-[#708238]/70 px-2 py-0.5 rounded-md tracking-wider">
                  {ponds[0]?.source === 'OSM_OVERPASS_LIVE' ? 'LIVE OSM DISCOVERY' : 'REGIONAL AOI'}
                </span>
              </h3>
              <span className="hidden lg:inline text-[11px] text-slate-400 font-mono">
                {farmCenter[1].toFixed(3)}°N, {farmCenter[0].toFixed(3)}°E
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-x-2 sm:gap-x-3 text-[9px] sm:text-[10px] font-mono text-slate-400 mt-0.5">
              <span><strong className="text-slate-200">{ponds.length}</strong> Local Ponds</span>
              <span>•</span>
              <span><strong className="text-slate-200">{totalAreaHa.toFixed(2)} ha</strong> Total Area</span>
              <span>•</span>
              <span className="hidden sm:inline text-[#a3be8c] font-semibold">Chlorella Monoculture</span>
            </div>
          </div>
        </div>

        {/* Right View Switcher (Map, Satellite, 3D) */}
        <div className="w-full sm:w-auto bg-[#0a110a]/95 border border-[#233318]/80 p-1 rounded-2xl shadow-xl flex items-center justify-between sm:justify-start space-x-1 pointer-events-auto">
          <button
            onClick={() => handleViewModeChange('map')}
            className={`flex items-center space-x-1.5 px-2 sm:px-3 py-1.5 rounded-xl text-xs font-semibold transition-all ${
              mapMode === 'map'
                ? 'bg-[#708238] text-white shadow-md shadow-[#708238]/40 font-bold'
                : 'text-slate-400 hover:text-slate-200 hover:bg-[#182313]'
            }`}
          >
            <Layers className="w-3.5 h-3.5" />
            <span>Map</span>
          </button>
          <button
            onClick={() => handleViewModeChange('satellite')}
            className={`flex items-center space-x-1.5 px-2 sm:px-3 py-1.5 rounded-xl text-xs font-semibold transition-all ${
              mapMode === 'satellite'
                ? 'bg-[#708238] text-white shadow-md shadow-[#708238]/40 font-bold'
                : 'text-slate-400 hover:text-slate-200 hover:bg-[#182313]'
            }`}
          >
            <span>Satellite</span>
          </button>
          <button
            onClick={() => handleViewModeChange('bhuvan')}
            className={`flex items-center space-x-1.5 px-2 sm:px-3 py-1.5 rounded-xl text-xs font-semibold transition-all ${
              mapMode === 'bhuvan'
                ? 'bg-[#84a948] text-slate-950 shadow-md shadow-[#84a948]/40 font-bold'
                : 'text-slate-400 hover:text-slate-200 hover:bg-[#182313]'
            }`}
          >
            <span className="text-[9px] font-mono bg-[#283618] text-[#d9ed92] border border-[#708238] px-1 rounded">ISRO</span>
            <span>Bhuvan</span>
          </button>
          <button
            onClick={() => handleViewModeChange('3d')}
            className={`flex items-center space-x-1.5 px-2 sm:px-3 py-1.5 rounded-xl text-xs font-semibold transition-all ${
              mapMode === '3d'
                ? 'bg-[#708238] text-white shadow-md shadow-[#708238]/40 font-bold'
                : 'text-slate-400 hover:text-slate-200 hover:bg-[#182313]'
            }`}
          >
            <span>3D</span>
          </button>
        </div>

      </div>

      {/* FLOATING MAP CONTROLS (Top Right of Map) */}
      <div className="absolute right-2 sm:right-5 top-28 sm:top-20 z-30 flex flex-col items-center space-y-2 bg-[#0a0f0a]/95 p-1.5 rounded-2xl border border-[#283618] shadow-2xl">
        <button
          onClick={() => mapRef.current?.zoomIn()}
          disabled={zoomLevel >= maxZoomLimit}
          className="w-8 h-8 rounded-xl flex items-center justify-center text-slate-300 hover:text-[#d9ed92] hover:bg-[#182313] disabled:opacity-35 disabled:cursor-not-allowed disabled:hover:bg-transparent disabled:hover:text-slate-300 transition-colors"
          title={zoomLevel >= maxZoomLimit ? 'Max available imagery zoom reached for this area' : 'Zoom In'}
        >
          <Plus className="w-4 h-4" />
        </button>

        <button
          onClick={() => mapRef.current?.zoomOut()}
          disabled={zoomLevel <= MIN_MAP_ZOOM}
          className="w-8 h-8 rounded-xl flex items-center justify-center text-slate-300 hover:text-[#d9ed92] hover:bg-[#182313] disabled:opacity-35 disabled:cursor-not-allowed disabled:hover:bg-transparent disabled:hover:text-slate-300 transition-colors"
          title="Zoom Out"
        >
          <Minus className="w-4 h-4" />
        </button>

        <div className="w-5 h-[1px] bg-[#283618]" />

        <button
          onClick={() => {
            mapRef.current?.flyTo({
              center: farmCenter,
              zoom: Math.min(15, maxZoomLimit),
              pitch: 0,
              bearing: 0
            });
          }}
          className="w-8 h-8 rounded-xl flex items-center justify-center text-slate-300 hover:text-[#d9ed92] hover:bg-[#182313] transition-colors"
          title="Re-center Map"
        >
          <Crosshair className="w-4 h-4" />
        </button>

        <button
          onClick={() => handleViewModeChange(mapMode === 'map' ? '3d' : 'map')}
          className="w-8 h-8 rounded-xl flex items-center justify-center text-slate-300 hover:text-[#d9ed92] hover:bg-[#182313] transition-colors"
          title="Toggle 3D View"
        >
          <Layers className="w-4 h-4 text-[#a3be8c]" />
        </button>
      </div>

      {/* ISRO BHUVAN HYDROLOGY OVERLAY (Bottom Center) */}
      {mapMode === 'bhuvan' && (
        <div className="absolute bottom-5 left-1/2 -translate-x-1/2 z-30 pointer-events-none hidden sm:flex">
          <div className="bg-[#0a0f0a]/95 backdrop-blur-xl border border-[#708238]/60 px-4 py-2.5 rounded-2xl shadow-2xl flex items-center space-x-3 pointer-events-auto">
            <div className="w-2.5 h-2.5 rounded-full bg-[#84a948] animate-ping" />
            <div className="text-xs">
              <span className="font-mono font-bold text-[#d9ed92] mr-2">ISRO BHUVAN FOUNDATION:</span>
              <span className="text-slate-300 font-medium">Sabarmati River Basin (5A1A2) • Proximity: 2.49 km to Sabarmati Channel • Deep Alluvial Aquifer</span>
            </div>
          </div>
        </div>
      )}

      {/* FLOATING POND HEALTH LEGEND (Bottom Left of Map) */}
      <div className="absolute left-5 bottom-5 z-30 bg-[#0a0f0a]/95 border border-[#283618] p-3.5 rounded-2xl shadow-2xl pointer-events-auto">
        <span className="text-[10px] font-mono font-bold text-slate-400 uppercase tracking-wider block mb-2">
          Pond Health
        </span>

        <div className="space-y-1.5 text-xs font-medium text-slate-300">
          <div className="flex items-center space-x-2">
            <span className="w-2.5 h-2.5 rounded-full bg-[#84a948] shadow-sm shadow-[#84a948]" />
            <span>Healthy</span>
          </div>

          <div className="flex items-center space-x-2">
            <span className="w-2.5 h-2.5 rounded-full bg-amber-400 shadow-sm shadow-amber-400" />
            <span>Warning</span>
          </div>

          <div className="flex items-center space-x-2">
            <span className="w-2.5 h-2.5 rounded-full bg-rose-500 shadow-sm shadow-rose-500 animate-pulse" />
            <span>Critical</span>
          </div>

          <div className="flex items-center space-x-2">
            <span className="w-2.5 h-2.5 rounded-full bg-slate-400" />
            <span>Offline</span>
          </div>
        </div>
      </div>

      {/* INTERACTIVE ZOOM SLIDER & LIVE DISTANCE SCALE (Bottom Right of Map) */}
      <div className="absolute right-5 bottom-5 z-30 bg-[#0a0f0a]/95 border border-[#283618] px-3 py-1.5 rounded-xl shadow-xl flex items-center space-x-3 text-[10px] font-mono text-slate-300 pointer-events-auto">
        <span className="text-slate-400">Zoom {zoomLevel.toFixed(1)}x</span>
        <input
          type="range"
          min={MIN_MAP_ZOOM}
          max={maxZoomLimit}
          step={0.1}
          value={Math.min(zoomLevel, maxZoomLimit)}
          aria-label="Map zoom slider"
          onChange={(e) => {
            const nextZoom = Math.min(maxZoomLimit, parseFloat(e.target.value));
            setZoomLevel(nextZoom);
            mapRef.current?.setZoom(nextZoom);
          }}
          className="w-20 h-1 accent-[#84a948] bg-[#283618] rounded-lg cursor-pointer"
        />
        <span className="text-[#d9ed92] min-w-[44px] text-right" title={`Max available zoom: ${maxZoomLimit}x • Scale: ~${scaleLabel}`}>
          ~{scaleLabel}
        </span>
      </div>

    </div>
  );
};
