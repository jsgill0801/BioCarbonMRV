import React, { useEffect, useState } from 'react';
import type { Pond } from '../types';
import { Layers, Eye, Satellite, SlidersHorizontal, X, Plus, Minus } from 'lucide-react';

interface BioCarbonPondFleetGridProps {
  ponds: Pond[];
  availablePonds: Pond[] | null;
  availablePondsError?: string | null;
  onSelectPond: (pond: Pond) => void;
  onTogglePond: (pondId: string, isActive: boolean) => Promise<void>;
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
  availablePonds,
  availablePondsError,
  onSelectPond,
  onTogglePond,
  selectedPondId
}) => {
  const [isManagerOpen, setIsManagerOpen] = useState(false);
  const [updatingPondId, setUpdatingPondId] = useState<string | null>(null);
  const [managerError, setManagerError] = useState<string | null>(null);
  const healthyCount = ponds.filter((p) => p.status === 'HEALTHY').length;
  const warningCount = ponds.filter((p) => p.status === 'WARNING').length;
  const criticalCount = ponds.filter((p) => p.status === 'CRITICAL').length;

  useEffect(() => {
    if (!isManagerOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setIsManagerOpen(false);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isManagerOpen]);

  const handleTogglePond = async (pond: Pond) => {
    const nextIsActive = !pond.is_active;
    setManagerError(null);
    setUpdatingPondId(pond.pond_id);
    try {
      await onTogglePond(pond.pond_id, nextIsActive);
    } catch (error) {
      setManagerError(error instanceof Error ? error.message : 'Failed to update this water body.');
    } finally {
      setUpdatingPondId(null);
    }
  };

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
                {ponds.length} Active
              </span>
            </h3>
            <p className="text-[11px] text-slate-400 mt-0.5">
              Active water bodies with live imagery · Click any pond for IoT & MRV details
            </p>
          </div>
        </div>

        <div className="flex flex-col sm:items-end gap-2">
          <div className="flex flex-wrap items-center gap-2 text-[10px] font-mono text-slate-400">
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
          <button
            type="button"
            onClick={() => {
              setManagerError(null);
              setIsManagerOpen(true);
            }}
            className="inline-flex items-center gap-2 self-start sm:self-end px-3 py-2 rounded-xl bg-[#16220e] border border-[#708238]/60 text-[#d9ed92] text-xs font-semibold hover:bg-[#1c2710] transition-colors cursor-pointer"
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            <span>Manage Water Bodies</span>
          </button>
        </div>
      </div>

      {isManagerOpen && (
        <div
          className="fixed inset-0 z-[70] bg-black/70 p-3 sm:p-6 flex items-center justify-center"
          onClick={() => setIsManagerOpen(false)}
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="water-body-manager-title"
            className="w-full max-w-xl max-h-[85vh] overflow-hidden rounded-3xl border border-[#708238]/60 bg-[#0b120a] shadow-2xl flex flex-col"
            onClick={(event) => event.stopPropagation()}
          >
            <header className="flex items-start justify-between gap-4 p-5 sm:p-6 border-b border-[#283618]">
              <div>
                <h2 id="water-body-manager-title" className="text-base sm:text-lg font-extrabold text-white">
                  Manage Water Bodies
                </h2>
                <p className="mt-1 text-xs text-slate-400">
                  Only mapped water bodies with existing sensor history can be added. Removing one keeps its data.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsManagerOpen(false)}
                aria-label="Close water body manager"
                className="p-2 rounded-xl text-slate-400 hover:text-white hover:bg-[#182313] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </header>

            <div className="overflow-y-auto p-4 sm:p-5 space-y-3">
              {managerError && (
                <p role="alert" className="rounded-xl border border-rose-800 bg-rose-950/50 p-3 text-xs text-rose-200">
                  {managerError}
                </p>
              )}
              {availablePondsError && (
                <p role="alert" className="rounded-xl border border-rose-800 bg-rose-950/50 p-3 text-xs text-rose-200">
                  {availablePondsError}
                </p>
              )}
              {availablePonds === null ? (
                <p className="py-6 text-center text-sm text-slate-400">
                  {availablePondsError ? 'Water body data could not be loaded.' : 'Loading available water bodies...'}
                </p>
              ) : availablePonds.length === 0 ? (
                <p className="py-6 text-center text-sm text-slate-400">
                  No water bodies with both mapped locations and sensor history are available.
                </p>
              ) : (
                availablePonds.map((pond) => {
                  const isActive = pond.is_active;
                  const isLastActive = isActive && ponds.length <= 1;
                  const isUpdating = updatingPondId === pond.pond_id;
                  return (
                    <div
                      key={pond.pond_id}
                      className="flex items-center justify-between gap-3 rounded-2xl border border-[#283618] bg-[#10170d] p-3 sm:p-4"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="truncate text-sm font-bold text-white">{pond.name}</span>
                          <span className="shrink-0 rounded-full border border-[#283618] px-2 py-0.5 text-[9px] font-mono text-slate-400">
                            {pond.pond_id}
                          </span>
                        </div>
                        <p className="mt-1 text-[10px] text-slate-400">
                          {pond.water_type || 'Water body'} · {pond.area.toFixed(2)} ha · {pond.current_biomass.toFixed(2)} g/L
                        </p>
                        <p className={`mt-1 text-[10px] font-semibold ${isActive ? 'text-[#a3be8c]' : 'text-slate-500'}`}>
                          {isActive ? 'Included in dashboard metrics' : 'Available to add'}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleTogglePond(pond)}
                        disabled={isUpdating || isLastActive}
                        title={isLastActive ? 'At least one water body must remain active' : undefined}
                        className={`shrink-0 inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-bold transition-colors disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer ${
                          isActive
                            ? 'bg-[#1a2415] text-slate-300 border border-[#34412a] hover:text-white'
                            : 'bg-[#84a948] text-slate-950 hover:bg-[#99b83c]'
                        }`}
                      >
                        {isActive ? <Minus className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
                        <span>{isActive ? 'Remove' : 'Add'}</span>
                      </button>
                    </div>
                  );
                })
              )}
            </div>

            <footer className="border-t border-[#283618] p-4 sm:p-5 flex items-center justify-between gap-3">
              <span className="text-[10px] text-slate-500">At least one water body must remain active.</span>
              <button
                type="button"
                onClick={() => setIsManagerOpen(false)}
                className="px-4 py-2 rounded-xl bg-[#84a948] text-slate-950 text-xs font-bold hover:bg-[#99b83c] cursor-pointer"
              >
                Done
              </button>
            </footer>
          </section>
        </div>
      )}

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
