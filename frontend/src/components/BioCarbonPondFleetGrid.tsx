import React from 'react';
import type { Pond } from '../types';
import { Layers, Eye, Satellite } from 'lucide-react';

interface BioCarbonPondFleetGridProps {
  ponds: Pond[];
  onSelectPond: (pond: Pond) => void;
  selectedPondId?: string;
}

const getSatelliteTileUrl = (lat?: number, lon?: number, zoom = 15): string | null => {
  if (typeof lat !== 'number' || typeof lon !== 'number') return null;
  const n = Math.pow(2, zoom);
  const x = Math.floor(((lon + 180) / 360) * n);
  const latRad = (lat * Math.PI) / 180;
  const y = Math.floor(((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n);
  return `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${zoom}/${y}/${x}`;
};

export const BioCarbonPondFleetGrid: React.FC<BioCarbonPondFleetGridProps> = ({
  ponds,
  onSelectPond,
  selectedPondId
}) => {
  const healthyCount = ponds.filter((p) => p.status === 'HEALTHY').length;
  const warningCount = ponds.filter((p) => p.status === 'WARNING').length;
  const criticalCount = ponds.filter((p) => p.status === 'CRITICAL').length;

  return (
    <div className="w-full h-full bg-[#0c140c]/95 border border-[#233318]/90 rounded-3xl p-6 shadow-2xl flex flex-col justify-between">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-5 pb-4 border-b border-[#233318]/80">
        <div className="flex items-center space-x-3">
          <div className="w-9 h-9 rounded-xl bg-[#182313] border border-[#708238]/50 text-[#d9ed92] flex items-center justify-center shadow-md shadow-[#182313]/50">
            <Layers className="w-4 h-4" />
          </div>
          <div>
            <h3 className="text-sm font-extrabold text-white flex items-center gap-2">
              <span>Local Pond & Water Body Fleet</span>
              <span className="text-[10px] font-mono font-bold bg-[#16220e] text-[#d9ed92] border border-[#708238]/50 px-2.5 py-0.5 rounded-full">
                {ponds.length} Discovered
              </span>
            </h3>
            <p className="text-[11px] text-slate-400 mt-0.5">
              Nearby ponds & lakes with live satellite imagery · Click any pond for IoT & MRV details
            </p>
          </div>
        </div>

        <div className="flex items-center space-x-2.5 text-[10px] font-mono text-slate-400">
          <span className="flex items-center gap-1.5 bg-[#060a06]/80 px-3 py-1 rounded-xl border border-[#233318]">
            <span className="w-2 h-2 rounded-full bg-[#84a948]" /> {healthyCount} Healthy
          </span>
          <span className="flex items-center gap-1.5 bg-[#060a06]/80 px-3 py-1 rounded-xl border border-[#233318]">
            <span className="w-2 h-2 rounded-full bg-amber-400" /> {warningCount} Warning
          </span>
          <span className="flex items-center gap-1.5 bg-[#060a06]/80 px-3 py-1 rounded-xl border border-[#233318]">
            <span className="w-2 h-2 rounded-full bg-rose-500 animate-pulse" /> {criticalCount} Critical
          </span>
        </div>
      </div>

      {/* 6 Local Pond Cards Grid */}
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-4 sm:gap-5 flex-1">
        {ponds.map((pond) => {
          const isCritical = pond.status === 'CRITICAL';
          const isWarning = pond.status === 'WARNING';
          const isSelected = selectedPondId === pond.pond_id;
          const tileUrl = getSatelliteTileUrl(pond.latitude, pond.longitude, 15);

          const statusColor = isCritical
            ? 'border-rose-900/70 bg-[#140b0b]/90 hover:border-rose-500/70 hover:shadow-lg hover:shadow-rose-900/20'
            : isWarning
            ? 'border-amber-900/60 bg-[#141209]/85 hover:border-amber-500/70 hover:shadow-lg hover:shadow-amber-900/20'
            : 'border-[#233318]/90 bg-[#0d160d]/85 hover:border-[#708238]/80 hover:shadow-lg hover:shadow-[#708238]/15';

          return (
            <div
              key={pond.pond_id}
              onClick={() => onSelectPond(pond)}
              className={`rounded-2xl overflow-hidden border transition-all cursor-pointer group flex flex-col justify-between ${statusColor} ${
                isSelected ? 'ring-2 ring-[#d9ed92] scale-[1.02]' : 'hover:scale-[1.01]'
              }`}
            >
              {/* Per-Pond Real Satellite Imagery Preview */}
              <div className="relative h-24 w-full bg-[#071008] overflow-hidden border-b border-[#233318]/70">
                {tileUrl && (
                  <img
                    src={tileUrl}
                    alt={`Satellite view of ${pond.name}`}
                    loading="lazy"
                    decoding="async"
                    className="w-full h-full object-cover object-center group-hover:scale-105 transition-transform duration-300"
                    onError={(e) => {
                      (e.currentTarget as HTMLImageElement).style.display = 'none';
                    }}
                  />
                )}
                <div className="absolute inset-0 bg-gradient-to-t from-[#0a100a] via-[#0a100a]/25 to-transparent" />

                {/* Top-Left ID + Status Dot */}
                <div className="absolute top-2 left-2.5 flex items-center gap-1.5 bg-[#060a06]/85 px-2 py-0.5 rounded-full border border-[#283618]">
                  <span
                    className={`w-2 h-2 rounded-full ${
                      isCritical ? 'bg-rose-500 animate-ping' : isWarning ? 'bg-amber-400' : 'bg-[#84a948]'
                    }`}
                  />
                  <span className="text-[10px] font-bold text-white font-mono">{pond.pond_id}</span>
                </div>

                {/* Top-Right Satellite Badge */}
                <div className="absolute top-2 right-2.5 flex items-center gap-1 bg-[#060a06]/80 px-1.5 py-0.5 rounded-md border border-[#283618] text-[9px] font-mono text-[#d9ed92]">
                  <Satellite className="w-2.5 h-2.5 text-[#84a948]" />
                  <span>{pond.water_type || 'lake'}</span>
                </div>

                {/* Bottom Coordinates Overlay */}
                {typeof pond.latitude === 'number' && typeof pond.longitude === 'number' && (
                  <div className="absolute bottom-1.5 left-2.5 text-[9px] font-mono text-slate-200/90">
                    {pond.latitude.toFixed(3)}°N, {pond.longitude.toFixed(3)}°E
                  </div>
                )}
              </div>

              {/* Pond Metadata & Live Biomass */}
              <div className="p-3.5 sm:p-4 flex-1 flex flex-col justify-between">
                <div>
                  <div className="text-xs font-semibold text-slate-100 truncate" title={pond.name}>
                    {pond.name}
                  </div>
                  <div className="text-[10px] text-slate-400 mt-0.5 truncate">
                    {pond.area} ha{pond.distance_km !== undefined ? ` · ${pond.distance_km} km away` : ''}
                  </div>
                </div>

                <div className="mt-3 pt-2 border-t border-[#233318]/70">
                  <div className="flex items-baseline justify-between font-mono">
                    <span className="text-base font-extrabold text-white">
                      {pond.current_biomass.toFixed(2)}
                    </span>
                    <span className="text-[10px] text-[#84a948] font-bold">g/L</span>
                  </div>

                  <div className="mt-1.5 flex items-center justify-between text-[9px] font-bold">
                    <span
                      className={
                        isCritical ? 'text-rose-400' : isWarning ? 'text-amber-400' : 'text-[#a3be8c]'
                      }
                    >
                      {pond.status}
                    </span>
                    <span className="text-[#84a948] opacity-0 group-hover:opacity-100 transition-opacity flex items-center gap-0.5 font-sans font-semibold">
                      <Eye className="w-3 h-3" /> Inspect
                    </span>
                  </div>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
