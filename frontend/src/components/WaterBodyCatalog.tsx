import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, LoaderCircle, MapPin, Minus, Plus, Search, Satellite, Waves } from 'lucide-react';
import type { WaterBodyCandidate, WaterBodySelection, WaterBodyVerification } from '../types';
import {
  browseWaterBodies,
  fetchLiveSettings,
  fetchSelectedWaterBodies,
  searchWaterBodies,
  setWaterBodyActive,
  verifyWaterBody
} from '../services/api';

type SearchMode = 'name' | 'nearby';

const formatDate = (value?: string) => value
  ? new Date(value).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })
  : 'No observation';

export function WaterBodyCatalog() {
  const [query, setQuery] = useState('');
  const [mode, setMode] = useState<SearchMode>('name');
  const [candidates, setCandidates] = useState<WaterBodyCandidate[]>([]);
  const [selected, setSelected] = useState<WaterBodySelection[]>([]);
  const [checks, setChecks] = useState<Record<string, WaterBodyVerification>>({});
  const [isLoading, setIsLoading] = useState(false);
  const [checkingId, setCheckingId] = useState<string | null>(null);
  const [updatingId, setUpdatingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const activeIds = useMemo(() => new Set(selected.map((item) => item.water_body_id)), [selected]);

  useEffect(() => {
    fetchSelectedWaterBodies()
      .then(setSelected)
      .catch((cause) => setLoadError(cause instanceof Error ? cause.message : 'Selected water bodies could not be loaded.'));
  }, []);

  const runSearch = async () => {
    setError(null);
    setIsLoading(true);
    setCandidates([]);
    setChecks({});
    try {
      if (mode === 'name') {
        const trimmed = query.trim();
        if (trimmed.length < 2) {
          setError('Enter at least two characters to search by water-body name.');
          return;
        }
        setCandidates(await searchWaterBodies(trimmed));
      } else {
        const settings = await fetchLiveSettings();
        setCandidates(await browseWaterBodies(settings.aoi_lat, settings.aoi_lon));
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Water-body search failed.');
    } finally {
      setIsLoading(false);
    }
  };

  const runCoverageCheck = async (candidate: WaterBodyCandidate) => {
    setError(null);
    setCheckingId(candidate.candidate_id);
    try {
      const result = await verifyWaterBody(candidate.candidate_id);
      setChecks((current) => ({ ...current, [candidate.candidate_id]: result }));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : `Coverage check failed for ${candidate.name}.`);
    } finally {
      setCheckingId(null);
    }
  };

  const toggleSelection = async (candidate: WaterBodyCandidate, isActive: boolean) => {
    setError(null);
    setUpdatingId(candidate.candidate_id);
    try {
      const updated = await setWaterBodyActive(candidate.candidate_id, isActive);
      setSelected((current) => {
        const remaining = current.filter((item) => item.water_body_id !== updated.water_body_id);
        return updated.is_active ? [...remaining, updated].sort((a, b) => a.name.localeCompare(b.name)) : remaining;
      });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : `Could not update ${candidate.name}.`);
    } finally {
      setUpdatingId(null);
    }
  };

  const renderCoverage = (candidateId: string, verification?: WaterBodyVerification) => {
    if (!verification) return null;
    const coverageRows = [
      ['Recent Sentinel-2 pixels', verification.coverage.sentinel2_imagery],
      ['Historical observations', verification.coverage.history],
      ['Water-masked spectral metrics', verification.coverage.metrics],
      ['Time-validated ML estimate', verification.coverage.ml_model]
    ] as const;
    const latest = verification.observations[verification.observations.length - 1];

    return (
      <div className="mt-3 rounded-xl border border-[#283618] bg-[#080d08] p-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          {coverageRows.map(([label, available]) => (
            <div key={`${candidateId}-${label}`} className="flex items-center gap-2 text-[11px]">
              {available
                ? <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                : <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" />}
              <span className={available ? 'text-slate-300' : 'text-slate-500'}>{label}</span>
              <span className={`ml-auto font-mono text-[9px] ${available ? 'text-emerald-300' : 'text-slate-500'}`}>
                {available ? 'VERIFIED' : 'MISSING'}
              </span>
            </div>
          ))}
        </div>

        {verification.reasons.length > 0 && (
          <ul className="mt-3 space-y-1 text-[10px] text-amber-200/90">
            {verification.reasons.map((reason) => <li key={reason}>• {reason}</li>)}
          </ul>
        )}

        {latest && (
          <div className="mt-3 border-t border-[#283618] pt-3">
            <p className="text-[9px] text-slate-500 font-mono uppercase">
              RETRIEVED · Sentinel-2 L2A · {formatDate(latest.datetime)}
            </p>
            <div className="mt-2 grid grid-cols-3 gap-2">
              {[
                ['NDWI', latest.ndwi.value],
                ['MNDWI', latest.mndwi.value],
                ['NDCI', latest.ndci.value]
              ].map(([label, value]) => (
                <div key={label} className="rounded-lg bg-[#10170d] px-2 py-1.5">
                  <p className="text-[9px] text-slate-500">{label}</p>
                  <p className="text-xs font-mono text-white">{Number(value).toFixed(4)}</p>
                </div>
              ))}
            </div>
            <p className="mt-2 text-[9px] text-slate-500">
              {latest.valid_pixel_count} SCL-water pixels · {verification.observation_count} observations over {verification.history_span_days} days
            </p>
          </div>
        )}

        {verification.forecast && (
          <div className="mt-3 border-t border-[#283618] pt-3 text-[10px] text-slate-300">
            <span className="text-violet-300 font-bold">MODELLED</span>
            <span> · NDCI forecast {verification.forecast.predicted_value.toFixed(4)} </span>
            <span className="text-slate-500">
              (90% interval {verification.forecast.prediction_interval_90[0].toFixed(4)}–{verification.forecast.prediction_interval_90[1].toFixed(4)})
            </span>
            <p className="mt-1 text-[9px] text-slate-500">
              Rolling RMSE {verification.forecast.validation.rmse.toFixed(4)} · bias {verification.forecast.validation.bias.toFixed(4)} · n={verification.forecast.validation.sample_count}
            </p>
          </div>
        )}

        <p className="mt-3 text-[9px] leading-relaxed text-slate-500">
          Chlorophyll-a, turbidity, biomass and CO₂ are not estimated: no validated lake-specific concentration calibration is available.
        </p>
      </div>
    );
  };

  const renderCandidate = (candidate: WaterBodyCandidate) => {
    const verification = checks[candidate.candidate_id];
    const isActive = activeIds.has(candidate.candidate_id);
    const isChecking = checkingId === candidate.candidate_id;
    const isUpdating = updatingId === candidate.candidate_id;

    return (
      <article key={candidate.candidate_id} className="rounded-2xl border border-[#283618] bg-[#10170d] p-3 sm:p-4">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-sm font-bold text-white">{candidate.name}</h3>
              <span className="rounded-full border border-[#34412a] px-2 py-0.5 text-[9px] font-mono text-slate-400">
                {candidate.water_type}
              </span>
            </div>
            <p className="mt-1 text-[10px] text-slate-400">
              {candidate.area_ha.toFixed(2)} ha · {candidate.latitude.toFixed(4)}, {candidate.longitude.toFixed(4)}
              {typeof candidate.distance_km === 'number' && Number.isFinite(candidate.distance_km)
                ? ` · ${candidate.distance_km.toFixed(1)} km`
                : ''}
            </p>
            <p className="mt-1 text-[9px] font-mono text-slate-600">{candidate.osm_id} · {candidate.source}</p>
          </div>

          <div className="flex shrink-0 gap-2">
            {!verification && !isActive && (
              <button
                type="button"
                onClick={() => runCoverageCheck(candidate)}
                disabled={isChecking}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[#708238]/60 bg-[#16220e] px-3 py-2 text-[11px] font-bold text-[#d9ed92] disabled:opacity-50"
              >
                {isChecking ? <LoaderCircle className="w-3.5 h-3.5 animate-spin" /> : <Satellite className="w-3.5 h-3.5" />}
                Check coverage
              </button>
            )}
            {(isActive || verification?.eligible) && (
              <button
                type="button"
                onClick={() => toggleSelection(candidate, !isActive)}
                disabled={isUpdating}
                className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-[11px] font-bold disabled:opacity-50 ${
                  isActive
                    ? 'border border-[#34412a] bg-[#1a2415] text-slate-300'
                    : 'bg-[#84a948] text-slate-950 hover:bg-[#99b83c]'
                }`}
              >
                {isUpdating
                  ? <LoaderCircle className="w-3.5 h-3.5 animate-spin" />
                  : isActive ? <Minus className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
                {isActive ? 'Remove' : 'Add'}
              </button>
            )}
          </div>
        </div>
        {renderCoverage(candidate.candidate_id, verification)}
      </article>
    );
  };

  return (
    <section className="mx-auto max-w-6xl space-y-6">
      <header className="rounded-3xl border border-[#233318] bg-[#0c140c]/95 p-5 sm:p-7">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[#708238]/50 bg-[#182313] text-[#d9ed92]">
            <Waves className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-lg sm:text-xl font-extrabold text-white">Source-verified water-body catalog</h1>
            <p className="mt-1 text-xs leading-relaxed text-slate-400">
              Search by name or browse near the selected map location. Add is enabled only after Sentinel-2 pixels,
              water-masked metrics, historical observations and an evaluated ML forecast are verified.
            </p>
          </div>
        </div>

        <form
          className="mt-5"
          onSubmit={(event) => {
            event.preventDefault();
            runSearch();
          }}
        >
          <div className="flex flex-col sm:flex-row gap-2">
            <div className="flex rounded-xl border border-[#283618] bg-[#10170d] p-1">
              {(['name', 'nearby'] as const).map((searchMode) => (
                <button
                  key={searchMode}
                  type="button"
                  onClick={() => setMode(searchMode)}
                  className={`rounded-lg px-3 py-2 text-[11px] font-semibold ${
                    mode === searchMode ? 'bg-[#283618] text-[#d9ed92]' : 'text-slate-400'
                  }`}
                >
                  {searchMode === 'name' ? 'Search name' : 'Browse nearby'}
                </button>
              ))}
            </div>
            {mode === 'name' && (
              <label className="relative min-w-0 flex-1">
                <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
                <input
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="Lake, reservoir, lagoon or water body"
                  className="w-full rounded-xl border border-[#283618] bg-[#080d08] py-2.5 pl-9 pr-3 text-sm text-white outline-none focus:border-[#708238]"
                />
              </label>
            )}
            <button
              type="submit"
              disabled={isLoading}
              className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#84a948] px-5 py-2.5 text-xs font-bold text-slate-950 disabled:opacity-50"
            >
              {isLoading ? <LoaderCircle className="h-4 w-4 animate-spin" /> : mode === 'nearby' ? <MapPin className="h-4 w-4" /> : <Search className="h-4 w-4" />}
              {mode === 'nearby' ? 'Browse area' : 'Search'}
            </button>
          </div>
        </form>

        {(error || loadError) && (
          <p role="alert" className="mt-4 rounded-xl border border-rose-800 bg-rose-950/40 p-3 text-xs text-rose-200">
            {error || loadError}
          </p>
        )}
      </header>

      {selected.length > 0 && (
        <section className="rounded-3xl border border-[#233318] bg-[#0c140c]/95 p-5 sm:p-7">
          <div className="mb-4 flex items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-white">Included water bodies</h2>
            <span className="rounded-full border border-[#708238]/50 bg-[#16220e] px-2.5 py-1 text-[10px] font-mono text-[#d9ed92]">
              {selected.length} selected
            </span>
          </div>
          <div className="space-y-3">
            {selected.map((item) => renderCandidate(item))}
          </div>
        </section>
      )}

      {(isLoading || candidates.length > 0) && (
        <section className="rounded-3xl border border-[#233318] bg-[#0c140c]/95 p-5 sm:p-7">
          <h2 className="mb-4 text-sm font-bold text-white">Catalog results</h2>
          {isLoading ? (
            <p className="flex items-center justify-center gap-2 py-8 text-xs text-slate-400">
              <LoaderCircle className="h-4 w-4 animate-spin" /> Searching public water-body records…
            </p>
          ) : candidates.length > 0 ? (
            <div className="space-y-3">{candidates.map(renderCandidate)}</div>
          ) : (
            <p className="py-8 text-center text-xs text-slate-400">No mapped water bodies found for this search.</p>
          )}
        </section>
      )}

      <p className="px-2 text-[10px] leading-relaxed text-slate-500">
        Provenance: water-body boundaries from OpenStreetMap; public Sentinel-2 L2A COGs via Element 84 Earth Search.
        A retrieved spectral index is not a measured chlorophyll-a concentration. Historic sensor rows are retained as
        legacy data and are excluded from this catalog and its predictions.
      </p>
    </section>
  );
}
