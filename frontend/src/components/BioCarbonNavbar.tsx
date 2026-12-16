import React, { useState, useEffect, useRef } from 'react';
import {
  Search,
  MapPin,
  Bell,
  ChevronDown,
  Home,
  Activity,
  Layers,
  Compass,
  ShieldCheck,
  FileText,
  SlidersHorizontal,
  RefreshCw,
  AlertTriangle,
  CheckCircle2
} from 'lucide-react';
import type { LiveSettings, NWDPEnvironmentalContext, Pond, CitySuggestion } from '../types';
import { fetchLiveSettings, updateLiveSettings, refreshLiveFeeds, searchCities } from '../services/api';

interface BioCarbonNavbarProps {
  activeTab: string;
  setActiveTab: (tab: string) => void;
  isSimulating: boolean;
  setIsSimulating: (sim: boolean) => void;
  wsStatus?: string;
  ponds: Pond[];
  onSelectPond: (pond: Pond) => void;
  isSettingsOpen: boolean;
  setIsSettingsOpen: (open: boolean) => void;
  onLiveDataRefreshed?: (envCtx?: NWDPEnvironmentalContext, ponds?: Pond[]) => void;
}

const locationPresets: Record<string, { lat: number; lon: number; subtitle: string }> = {
  'Gujarat Algae Farm': {
    lat: 23.21,
    lon: 72.63,
    subtitle: 'Gandhinagar · Sant Sarovar, Vavol Lake, Indroda'
  },
  'Gandhinagar Site #02': {
    lat: 23.22,
    lon: 72.65,
    subtitle: 'Gandhinagar East · Sant Sarovar, Sector-14 Pond'
  },
  'Kutch Coastal Facility': {
    lat: 23.25,
    lon: 69.67,
    subtitle: 'Bhuj, Kutch · Hamirsar, Desalsar, Chatedi Lakes'
  },
  'Surat Carbon Sink': {
    lat: 21.19,
    lon: 72.83,
    subtitle: 'Surat · Gopi Talav, Tapi Basin, Sarthana Lake'
  }
};

export const BioCarbonNavbar: React.FC<BioCarbonNavbarProps> = ({
  activeTab,
  setActiveTab,
  isSimulating: _isSimulating,
  setIsSimulating: _setIsSimulating,
  wsStatus = 'CONNECTED',
  ponds,
  onSelectPond,
  isSettingsOpen,
  setIsSettingsOpen,
  onLiveDataRefreshed
}) => {
  const [selectedLocation, setSelectedLocation] = useState('Gujarat Algae Farm');
  const [searchQuery, setSearchQuery] = useState('');
  const [citySuggestions, setCitySuggestions] = useState<CitySuggestion[]>([]);
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [isSearchingCities, setIsSearchingCities] = useState(false);
  const [isLocationOpen, setIsLocationOpen] = useState(false);
  const [isNotificationsOpen, setIsNotificationsOpen] = useState(false);
  const [alertsAcknowledged, setAlertsAcknowledged] = useState(false);
  const [switchingLocation, setSwitchingLocation] = useState(false);
  const [liveSettings, setLiveSettings] = useState<LiveSettings | null>(null);
  const [savingSettings, setSavingSettings] = useState(false);
  const [currentTime, setCurrentTime] = useState('');

  const searchRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const locationRef = useRef<HTMLDivElement | null>(null);
  const settingsRef = useRef<HTMLDivElement | null>(null);
  const notifRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const updateClock = () => {
      const now = new Date();
      const dateStr = now.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
      const timeStr = now.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
      setCurrentTime(`${dateStr}, ${timeStr} IST`);
    };
    updateClock();
    const interval = setInterval(updateClock, 1000);
    return () => clearInterval(interval);
  }, []);

  // Load initial live settings once so location label matches backend AOI
  useEffect(() => {
    fetchLiveSettings()
      .then((s) => {
        setLiveSettings(s);
        const match = Object.entries(locationPresets).find(
          ([, coords]) => Math.abs(coords.lat - s.aoi_lat) < 0.03 && Math.abs(coords.lon - s.aoi_lon) < 0.03
        );
        if (match) setSelectedLocation(match[0]);
      })
      .catch(() => null);
  }, []);

  // Load live settings whenever Settings panel is opened (e.g. from Sidebar)
  useEffect(() => {
    if (isSettingsOpen && !liveSettings) {
      fetchLiveSettings()
        .then(setLiveSettings)
        .catch((err) => console.error('Failed to load live settings:', err));
    }
  }, [isSettingsOpen, liveSettings]);

  // Debounced live city autocomplete search
  useEffect(() => {
    const trimmed = searchQuery.trim();
    if (trimmed.length < 2) {
      setCitySuggestions([]);
      setIsSearchingCities(false);
      return;
    }
    setIsSearchingCities(true);
    const timer = setTimeout(() => {
      searchCities(trimmed)
        .then((res) => {
          setCitySuggestions(res);
          setIsSearchOpen(true);
        })
        .catch(() => setCitySuggestions([]))
        .finally(() => setIsSearchingCities(false));
    }, 250);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  // Ctrl+K / Cmd+K shortcut to focus city search
  useEffect(() => {
    const handleShortcut = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        searchInputRef.current?.focus();
      }
    };
    window.addEventListener('keydown', handleShortcut);
    return () => window.removeEventListener('keydown', handleShortcut);
  }, []);

  // Close dropdowns on outside click or Escape key
  useEffect(() => {
    if (!isLocationOpen && !isSettingsOpen && !isNotificationsOpen && !isSearchOpen) return;

    const handleClickOutside = (e: MouseEvent) => {
      if (searchRef.current && !searchRef.current.contains(e.target as Node)) {
        setIsSearchOpen(false);
      }
      if (locationRef.current && !locationRef.current.contains(e.target as Node)) {
        setIsLocationOpen(false);
      }
      if (settingsRef.current && !settingsRef.current.contains(e.target as Node)) {
        setIsSettingsOpen(false);
      }
      if (notifRef.current && !notifRef.current.contains(e.target as Node)) {
        setIsNotificationsOpen(false);
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsSearchOpen(false);
        setIsLocationOpen(false);
        setIsSettingsOpen(false);
        setIsNotificationsOpen(false);
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    window.addEventListener('keydown', handleKeyDown);

    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isSearchOpen, isLocationOpen, isSettingsOpen, isNotificationsOpen, setIsSettingsOpen]);

  const handleSelectCity = async (city: CitySuggestion) => {
    setSelectedLocation(city.name);
    setSearchQuery(city.name);
    setIsSearchOpen(false);
    setSwitchingLocation(true);
    try {
      const updated = await updateLiveSettings({ aoi_lat: city.latitude, aoi_lon: city.longitude });
      setLiveSettings(updated);
      const refreshed = await refreshLiveFeeds();
      if (onLiveDataRefreshed) {
        onLiveDataRefreshed(refreshed?.environmental_context, refreshed?.ponds);
      }
      if (activeTab !== 'dashboard' && activeTab !== 'farm_map') {
        setActiveTab('dashboard');
      }
    } catch (err) {
      console.error('Failed to jump map to city:', err);
    } finally {
      setSwitchingLocation(false);
    }
  };

  const handleSelectLocation = async (loc: string) => {
    setSelectedLocation(loc);
    setIsLocationOpen(false);
    const preset = locationPresets[loc];
    if (!preset) return;
    setSwitchingLocation(true);
    try {
      const updated = await updateLiveSettings({ aoi_lat: preset.lat, aoi_lon: preset.lon });
      setLiveSettings(updated);
      const refreshed = await refreshLiveFeeds();
      if (onLiveDataRefreshed) {
        onLiveDataRefreshed(refreshed?.environmental_context, refreshed?.ponds);
      }
    } catch (err) {
      console.error('Failed to update AOI location:', err);
    } finally {
      setSwitchingLocation(false);
    }
  };

  const handleSaveSettings = async () => {
    if (!liveSettings) return;
    setSavingSettings(true);
    try {
      const updated = await updateLiveSettings(liveSettings);
      setLiveSettings(updated);
      const refreshed = await refreshLiveFeeds();
      if (onLiveDataRefreshed) {
        onLiveDataRefreshed(refreshed?.environmental_context, refreshed?.ponds);
      }
      setIsSettingsOpen(false);
    } catch (err) {
      console.error('Failed to update live settings:', err);
    } finally {
      setSavingSettings(false);
    }
  };

  const handleSyncNow = async () => {
    setSavingSettings(true);
    try {
      const refreshed = await refreshLiveFeeds();
      if (refreshed?.settings) setLiveSettings(refreshed.settings);
      if (onLiveDataRefreshed) {
        onLiveDataRefreshed(refreshed?.environmental_context, refreshed?.ponds);
      }
    } catch (err) {
      console.error('Failed to refresh live feeds:', err);
    } finally {
      setSavingSettings(false);
    }
  };

  const locations = Object.keys(locationPresets);
  const alertPonds = ponds.filter((p) => p.status === 'CRITICAL' || p.status === 'WARNING');

  const mainTabs = [
    { id: 'dashboard', label: 'Dashboard', icon: Activity },
    { id: 'farm_map', label: 'Ponds & Twin', icon: Layers },
    { id: 'remote_sensing', label: 'Remote Sensing', icon: Compass },
    { id: 'passport', label: 'Carbon Passport', icon: ShieldCheck },
    { id: 'reports', label: 'MRV Reports', icon: FileText },
    { id: 'landing', label: 'Landing Page', icon: Home }
  ];

  return (
    <header className="w-full bg-[#060a06]/96 border-b border-[#233318]/90 px-3 sm:px-4 lg:px-6 py-2.5 flex items-center justify-between sticky top-0 z-50 shadow-2xl">
      {/* LEFT: Brand Logo & Title */}
      <div
        className="flex items-center space-x-3 cursor-pointer group select-none flex-shrink-0"
        onClick={() => setActiveTab('landing')}
      >
        <div className="relative w-9 h-9 flex items-center justify-center">
          <div className="absolute inset-0 rounded-full border-2 border-[#84a948]/80 scale-100 group-hover:scale-110 transition-transform" />
          <div className="absolute inset-0 rounded-full border-2 border-[#d9ed92]/60 translate-x-1.5 opacity-80" />
          <div className="w-3 h-3 rounded-full bg-[#84a948] shadow-lg shadow-[#84a948]/50" />
        </div>

        <div>
          <div className="flex items-center space-x-1.5">
            <span className="text-lg font-black tracking-tight text-white font-sans">
              BioCarbon<span className="text-[#a3be8c]">MRV</span>
            </span>
          </div>
          <p className="text-[9px] font-mono tracking-widest text-slate-400 uppercase font-bold">
            ALGAE CARBON INTELLIGENCE
          </p>
        </div>
      </div>

      {/* CENTER: Navigation Tabs */}
      <nav className="hidden lg:flex items-center space-x-1 bg-[#10170d] p-1 rounded-xl border border-[#283618]">
        {mainTabs.map((tab) => {
          const Icon = tab.icon;
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id)}
              className={`flex items-center space-x-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                isActive
                  ? 'bg-gradient-to-r from-[#6b8e23] to-[#84a948] text-slate-950 shadow-md shadow-[#6b8e23]/30 font-bold'
                  : 'text-slate-400 hover:text-slate-200 hover:bg-[#182313]'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </nav>

      {/* RIGHT: City Search, Location Selector, Live Settings, Clock & Alerts Bell */}
      <div className="flex items-center space-x-2 sm:space-x-3">
        {/* City Search Bar with Live Autocomplete */}
        <div ref={searchRef} className="hidden md:flex items-center relative w-52">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            ref={searchInputRef}
            type="text"
            value={searchQuery}
            onFocus={() => {
              if (citySuggestions.length > 0) setIsSearchOpen(true);
            }}
            onChange={(e) => {
              setSearchQuery(e.target.value);
              if (e.target.value.trim().length >= 2) setIsSearchOpen(true);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && citySuggestions.length > 0) {
                e.preventDefault();
                handleSelectCity(citySuggestions[0]);
              }
            }}
            placeholder="Search city..."
            className="w-full bg-[#10170d] text-slate-200 placeholder-slate-500 text-xs rounded-xl pl-8 pr-10 py-1.5 border border-[#283618] focus:outline-none focus:border-[#84a948]/70 transition-all"
          />
          <div className="absolute right-2 top-1/2 -translate-y-1/2 px-1 py-0.5 bg-[#182313] text-slate-400 text-[9px] font-mono font-semibold rounded">
            {isSearchingCities ? '...' : '⌘K'}
          </div>

          {isSearchOpen && (citySuggestions.length > 0 || isSearchingCities) && (
            <div className="absolute left-0 top-full mt-2 w-72 bg-[#0d140c] border border-[#283618] rounded-xl shadow-2xl py-1.5 z-50">
              <div className="px-3.5 py-1 border-b border-[#233318] text-[10px] font-mono uppercase tracking-wider text-slate-400">
                City Suggestions (Updates Map & Ponds)
              </div>
              {isSearchingCities && citySuggestions.length === 0 ? (
                <div className="px-3.5 py-2.5 text-xs text-slate-400 font-mono">Searching cities...</div>
              ) : (
                citySuggestions.map((city, idx) => (
                  <button
                    key={`${city.name}-${city.latitude}-${city.longitude}-${idx}`}
                    onClick={() => handleSelectCity(city)}
                    className="w-full text-left px-3.5 py-2 hover:bg-[#182313] transition-colors cursor-pointer"
                  >
                    <div className="text-xs font-semibold text-slate-100 flex items-center justify-between">
                      <span>{city.name}</span>
                      <span className="text-[9px] font-mono text-[#a3be8c]">
                        {city.latitude.toFixed(2)}°, {city.longitude.toFixed(2)}°
                      </span>
                    </div>
                    <div className="text-[10px] text-slate-400 truncate">
                      {city.display_name}
                    </div>
                  </button>
                ))
              )}
            </div>
          )}
        </div>

        {/* Location Dropdown Pill */}
        <div ref={locationRef} className="relative hidden sm:block">
          <button
            onClick={() => setIsLocationOpen(!isLocationOpen)}
            disabled={switchingLocation}
            className="flex items-center space-x-2 px-3 py-1.5 rounded-xl bg-[#10170d] border border-[#283618] text-xs text-slate-200 hover:border-[#708238]/60 transition-all font-medium cursor-pointer disabled:opacity-60"
          >
            {switchingLocation ? (
              <RefreshCw className="w-3.5 h-3.5 text-[#a3be8c] animate-spin" />
            ) : (
              <MapPin className="w-3.5 h-3.5 text-[#a3be8c]" />
            )}
            <span className="truncate max-w-[140px]">
              {switchingLocation ? 'Syncing AOI...' : selectedLocation}
            </span>
            <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
          </button>

          {isLocationOpen && (
            <div className="absolute right-0 mt-2 w-72 bg-[#0d140c] border border-[#283618] rounded-xl shadow-2xl py-1.5 z-50">
              <div className="px-3.5 py-1.5 border-b border-[#233318] text-[10px] font-mono uppercase tracking-wider text-slate-400">
                Select Region & Water Bodies
              </div>
              {locations.map((loc) => {
                const info = locationPresets[loc];
                return (
                  <button
                    key={loc}
                    onClick={() => handleSelectLocation(loc)}
                    className={`w-full text-left px-3.5 py-2 transition-colors cursor-pointer ${
                      selectedLocation === loc
                        ? 'bg-[#283618] text-[#d9ed92]'
                        : 'text-slate-300 hover:bg-[#182313]'
                    }`}
                  >
                    <div className="text-xs font-semibold flex items-center justify-between">
                      <span>{loc}</span>
                      <span className="text-[9px] font-mono text-slate-400">
                        {info.lat.toFixed(2)}°, {info.lon.toFixed(2)}°
                      </span>
                    </div>
                    <div className="text-[10px] text-slate-400 truncate mt-0.5">{info.subtitle}</div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Live Data Settings Popover */}
        <div ref={settingsRef} className="relative">
          <button
            onClick={() => setIsSettingsOpen(!isSettingsOpen)}
            title="Configure Live Data Settings"
            className="flex items-center space-x-1.5 px-2.5 py-1.5 rounded-xl bg-[#10170d] border border-[#283618] text-xs text-slate-200 hover:text-[#d9ed92] hover:border-[#708238] transition-all font-mono cursor-pointer"
          >
            <SlidersHorizontal className="w-3.5 h-3.5 text-[#a3be8c]" />
            <span className="hidden md:inline text-[11px]">
              {liveSettings?.data_mode || 'LIVE'}
            </span>
          </button>

          {isSettingsOpen && (
            <div className="absolute right-0 mt-2 w-80 bg-[#0d140c] border border-[#283618] rounded-2xl shadow-2xl p-4 z-50 space-y-3">
              <div className="flex items-center justify-between border-b border-[#233318] pb-2">
                <span className="text-xs font-bold text-[#d9ed92] uppercase tracking-wider">Live Data Settings</span>
                <button
                  onClick={handleSyncNow}
                  disabled={savingSettings}
                  className="flex items-center gap-1 text-[10px] font-mono px-2 py-1 rounded-lg bg-[#1c2710] text-[#d9ed92] border border-[#708238]/50 hover:bg-[#283618] disabled:opacity-50 cursor-pointer"
                >
                  <RefreshCw className={`w-3 h-3 ${savingSettings ? 'animate-spin' : ''}`} />
                  <span>Sync Now</span>
                </button>
              </div>

              {liveSettings ? (
                <div className="space-y-2.5 text-xs">
                  <div>
                    <label className="block text-[10px] text-slate-400 uppercase font-mono mb-1">Data Mode</label>
                    <div className="grid grid-cols-2 gap-1.5">
                      {(['LIVE', 'HISTORICAL'] as const).map((mode) => (
                        <button
                          key={mode}
                          onClick={() => setLiveSettings({ ...liveSettings, data_mode: mode })}
                          className={`py-1.5 rounded-lg font-mono text-[11px] font-bold border transition-all cursor-pointer ${
                            liveSettings.data_mode === mode
                              ? 'bg-[#84a948] text-slate-950 border-[#84a948]'
                              : 'bg-[#10170d] text-slate-300 border-[#283618]'
                          }`}
                        >
                          {mode}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[10px] text-slate-400 uppercase font-mono mb-1">AOI Lat</label>
                      <input
                        type="number"
                        step="0.01"
                        value={liveSettings.aoi_lat}
                        onChange={(e) => setLiveSettings({ ...liveSettings, aoi_lat: parseFloat(e.target.value) || 0 })}
                        className="w-full bg-[#10170d] border border-[#283618] rounded-lg px-2 py-1 text-xs font-mono text-slate-200"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] text-slate-400 uppercase font-mono mb-1">AOI Lon</label>
                      <input
                        type="number"
                        step="0.01"
                        value={liveSettings.aoi_lon}
                        onChange={(e) => setLiveSettings({ ...liveSettings, aoi_lon: parseFloat(e.target.value) || 0 })}
                        className="w-full bg-[#10170d] border border-[#283618] rounded-lg px-2 py-1 text-xs font-mono text-slate-200"
                      />
                    </div>
                  </div>

                  <label className="flex items-center justify-between text-[11px] text-slate-300 cursor-pointer">
                    <span>Live Open-Meteo Weather</span>
                    <input
                      type="checkbox"
                      checked={liveSettings.live_weather_enabled}
                      onChange={(e) => setLiveSettings({ ...liveSettings, live_weather_enabled: e.target.checked })}
                      className="accent-[#84a948]"
                    />
                  </label>

                  <label className="flex items-center justify-between text-[11px] text-slate-300 cursor-pointer">
                    <span>Live Copernicus STAC</span>
                    <input
                      type="checkbox"
                      checked={liveSettings.live_satellite_enabled}
                      onChange={(e) => setLiveSettings({ ...liveSettings, live_satellite_enabled: e.target.checked })}
                      className="accent-[#84a948]"
                    />
                  </label>

                  <div>
                    <label className="block text-[10px] text-slate-400 uppercase font-mono mb-1">
                      WS Interval (sec): {liveSettings.telemetry_interval_seconds}s
                    </label>
                    <input
                      type="range"
                      min="1"
                      max="15"
                      step="0.5"
                      value={liveSettings.telemetry_interval_seconds}
                      onChange={(e) => setLiveSettings({ ...liveSettings, telemetry_interval_seconds: parseFloat(e.target.value) })}
                      className="w-full accent-[#84a948]"
                    />
                  </div>

                  <button
                    onClick={handleSaveSettings}
                    disabled={savingSettings}
                    className="w-full py-2 rounded-xl bg-[#84a948] hover:bg-[#99b83c] text-slate-950 font-bold text-xs transition-all disabled:opacity-50 cursor-pointer"
                  >
                    {savingSettings ? 'Applying...' : 'Save & Apply Live Settings'}
                  </button>
                </div>
              ) : (
                <p className="text-[11px] text-slate-400 font-mono">Loading backend live settings...</p>
              )}
            </div>
          )}
        </div>

        {/* Live Data Clock & WebSocket Stream Indicator */}
        <div className="hidden 2xl:flex items-center space-x-2 px-3 py-1.5 rounded-xl bg-[#10170d] border border-[#283618] text-xs font-mono">
          <span className={`w-2 h-2 rounded-full ${wsStatus === 'CONNECTED' ? 'bg-[#84a948] animate-pulse' : wsStatus === 'RECONNECTING' ? 'bg-amber-400 animate-ping' : 'bg-slate-400'}`} />
          <span className="text-slate-300 font-medium">
            {wsStatus === 'CONNECTED' ? 'WS Stream Active' : wsStatus === 'RECONNECTING' ? 'WS Reconnecting...' : 'REST Fallback'}
          </span>
          <span className="text-slate-500">•</span>
          <span className="text-slate-400 text-[11px]">{currentTime || 'Live IST'}</span>
        </div>

        {/* Notifications Bell Popover */}
        <div ref={notifRef} className="relative">
          <button
            onClick={() => {
              setIsNotificationsOpen(!isNotificationsOpen);
              setAlertsAcknowledged(true);
            }}
            title="Active Pond & Telemetry Alerts"
            className="relative p-2 rounded-xl bg-[#10170d] border border-[#283618] text-slate-300 hover:text-[#d9ed92] hover:border-[#708238] transition-all cursor-pointer"
          >
            <Bell className="w-4 h-4" />
            {alertPonds.length > 0 && !alertsAcknowledged && (
              <span className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-rose-500 animate-pulse" />
            )}
          </button>

          {isNotificationsOpen && (
            <div className="absolute right-0 mt-2 w-80 bg-[#0d140c] border border-[#283618] rounded-2xl shadow-2xl p-3.5 z-50 space-y-2.5">
              <div className="flex items-center justify-between border-b border-[#233318] pb-2">
                <span className="text-xs font-bold text-[#d9ed92] uppercase tracking-wider">
                  Active Alerts ({alertPonds.length})
                </span>
                <span className="text-[10px] font-mono text-slate-400">{selectedLocation}</span>
              </div>

              {alertPonds.length > 0 ? (
                <div className="space-y-2 max-h-64 overflow-y-auto">
                  {alertPonds.map((pond) => {
                    const isCritical = pond.status === 'CRITICAL';
                    return (
                      <button
                        key={pond.pond_id}
                        onClick={() => {
                          setIsNotificationsOpen(false);
                          onSelectPond(pond);
                        }}
                        className={`w-full text-left p-2.5 rounded-xl border transition-colors cursor-pointer ${
                          isCritical
                            ? 'bg-rose-950/60 border-rose-800/70 hover:border-rose-500'
                            : 'bg-amber-950/50 border-amber-800/60 hover:border-amber-500'
                        }`}
                      >
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-bold text-white flex items-center gap-1.5">
                            <AlertTriangle className={`w-3.5 h-3.5 ${isCritical ? 'text-rose-400' : 'text-amber-400'}`} />
                            <span className="truncate max-w-[170px]">{pond.name}</span>
                          </span>
                          <span className={`text-[9px] font-mono font-bold ${isCritical ? 'text-rose-300' : 'text-amber-300'}`}>
                            {pond.status}
                          </span>
                        </div>
                        <p className="text-[10px] text-slate-300 mt-1">
                          Biomass: {pond.current_biomass.toFixed(2)} g/L · Click to inspect digital twin
                        </p>
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div className="flex items-center gap-2 text-xs text-[#a3be8c] py-2">
                  <CheckCircle2 className="w-4 h-4" />
                  <span>All ponds operating within normal limits.</span>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </header>
  );
};
