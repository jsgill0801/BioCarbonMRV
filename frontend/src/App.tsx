import { useState, useEffect } from 'react';
import { BioCarbonNavbar } from './components/BioCarbonNavbar';
import { BioCarbonSidebar } from './components/BioCarbonSidebar';
import { BioCarbonGISMap } from './components/BioCarbonGISMap';
import { BioCarbonCommandCenter } from './components/BioCarbonCommandCenter';
import { BioCarbonBottomKPIs } from './components/BioCarbonBottomKPIs';
import { LandingPage } from './components/LandingPage';
import { FarmMap } from './components/FarmMap';
import { PondDigitalTwin } from './components/PondDigitalTwin';
import { EvidenceModal } from './components/EvidenceModal';
import { RemoteSensingViewer } from './components/RemoteSensingViewer';
import { CarbonPassportView } from './components/CarbonPassportView';
import { ReportGenerator } from './components/ReportGenerator';
import { DemoScenarioWalker } from './components/DemoScenarioWalker';
import { BioCarbonPondFleetGrid } from './components/BioCarbonPondFleetGrid';
import { useTelemetryWebSocket } from './services/websocket';
import type { Pond, CO2Sequestration, VerificationScore, NWDPEnvironmentalContext } from './types';
import {
  fetchFarmPonds,
  fetchAvailableFarmPonds,
  updateFarmPondActivation,
  fetchFarmCarbon,
  fetchFarmVerification,
  fetchNWDPContext,
  triggerSensorTick
} from './services/api';

export function App() {
  const [activeTab, setActiveTab] = useState<string>('landing');
  const [ponds, setPonds] = useState<Pond[]>([]);
  const [availablePonds, setAvailablePonds] = useState<Pond[] | null>(null);
  const [availablePondsError, setAvailablePondsError] = useState<string | null>(null);
  const [carbonData, setCarbonData] = useState<CO2Sequestration | null>(null);
  const [verificationData, setVerificationData] = useState<VerificationScore | null>(null);
  const [nwdpContext, setNwdpContext] = useState<NWDPEnvironmentalContext | null>(null);

  const [selectedPond, setSelectedPond] = useState<Pond | null>(null);
  const [evidencePondId, setEvidencePondId] = useState<string | null>(null);
  const [isEvidenceOpen, setIsEvidenceOpen] = useState<boolean>(false);
  const [isSimulating, setIsSimulating] = useState<boolean>(true);
  const [isSettingsOpen, setIsSettingsOpen] = useState<boolean>(false);
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    if (typeof window !== 'undefined') {
      return localStorage.getItem('biocarbon_theme') !== 'light';
    }
    return true;
  });

  useEffect(() => {
    document.documentElement.classList.toggle('light-mode', !darkMode);
    localStorage.setItem('biocarbon_theme', darkMode ? 'dark' : 'light');
  }, [darkMode]);

  // Real-time WebSocket Telemetry Stream Consumer with Auto-Reconnect
  const { status: wsStatus } = useTelemetryWebSocket((frame) => {
    if (frame.nwdp_environmental_context) {
      setNwdpContext(frame.nwdp_environmental_context);
    }
    if (frame.farm_carbon) {
      setCarbonData((prev) => (prev ? { ...prev, ...frame.farm_carbon } : (frame.farm_carbon as CO2Sequestration)));
    }
    if (frame.farm_verification) {
      setVerificationData((prev) => (prev ? { ...prev, ...frame.farm_verification } : (frame.farm_verification as VerificationScore)));
    }
    if (frame.ponds && frame.ponds.length > 0) {
      setPonds((prevPonds) =>
        prevPonds.map((p) => {
          const updated = frame.ponds?.find((up) => up.pond_id === p.pond_id);
          if (!updated) return p;
          return {
            ...p,
            status: updated.status,
            current_biomass: updated.sensor_values?.biomass_density ?? p.current_biomass
          };
        })
      );
    }
  });

  // Initial load & REST polling loop fallback if WebSocket disconnected
  useEffect(() => {
    const loadData = async () => {
      const availablePondsRequest = fetchAvailableFarmPonds()
        .then((available) => {
          setAvailablePonds(available);
          setAvailablePondsError(null);
        })
        .catch((availableError) => {
          console.error('Failed to load water bodies with available data:', availableError);
          setAvailablePonds(null);
          setAvailablePondsError('Could not load eligible water bodies. Please retry by refreshing the page.');
        });
      try {
        const [pData, cData, vData, nData] = await Promise.all([
          fetchFarmPonds(),
          fetchFarmCarbon(),
          fetchFarmVerification(),
          fetchNWDPContext().catch(() => null)
        ]);
        setPonds(pData);
        setCarbonData(cData);
        setVerificationData(vData);
        if (nData) setNwdpContext(nData);
      } catch (err) {
        console.error(err);
      }
      await availablePondsRequest;
    };

    loadData();

    // Only run REST polling if WebSocket is NOT connected (REST fallback)
    const interval = setInterval(async () => {
      if (isSimulating && wsStatus !== 'CONNECTED') {
        await triggerSensorTick();
        loadData();
      }
    }, 4000);

    return () => clearInterval(interval);
  }, [isSimulating, wsStatus]);

  const handleTabChange = (newTab: string) => {
    setActiveTab(newTab);
    // Immediately dismiss any active modal/twin when navigating between tabs
    setSelectedPond(null);
    setIsEvidenceOpen(false);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleOpenEvidence = (pondId?: string, closeTwin = false) => {
    if (pondId) setEvidencePondId(pondId);
    if (closeTwin) setSelectedPond(null);
    setIsEvidenceOpen(true);
  };

  const handlePondActivationChange = async (pondId: string, isActive: boolean) => {
    const updatedPond = await updateFarmPondActivation(pondId, isActive);
    setAvailablePonds((current) =>
      current
        ? current.map((pond) => (pond.pond_id === updatedPond.pond_id ? updatedPond : pond))
        : [updatedPond]
    );
    setAvailablePondsError(null);
    setPonds((current) => {
      const remaining = current.filter((pond) => pond.pond_id !== updatedPond.pond_id);
      return updatedPond.is_active
        ? [...remaining, updatedPond].sort((a, b) => a.pond_id.localeCompare(b.pond_id))
        : remaining;
    });
    if (!isActive) {
      setSelectedPond((current) => current?.pond_id === pondId ? null : current);
    }

    try {
      const [updatedCarbon, updatedVerification] = await Promise.all([
        fetchFarmCarbon(),
        fetchFarmVerification()
      ]);
      setCarbonData(updatedCarbon);
      setVerificationData(updatedVerification);
    } catch (err) {
      console.error('Water body selection changed, but farm summary refresh failed:', err);
    }
  };

  // Universal Escape key safeguard for all active overlays
  useEffect(() => {
    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (isEvidenceOpen) {
          setIsEvidenceOpen(false);
        } else if (selectedPond) {
          setSelectedPond(null);
        }
      }
    };
    window.addEventListener('keydown', handleGlobalKeyDown);
    return () => window.removeEventListener('keydown', handleGlobalKeyDown);
  }, [isEvidenceOpen, selectedPond]);

  return (
    <div className={`min-h-screen bg-dark-olive-algae text-slate-100 font-sans overflow-x-hidden ${activeTab !== 'landing' ? 'pb-10' : ''}`}>
      {/* Top BioCarbonMRV Navbar (hidden on landing page) */}
      {activeTab !== 'landing' && (
        <BioCarbonNavbar
          activeTab={activeTab}
          setActiveTab={handleTabChange}
          isSimulating={isSimulating}
          setIsSimulating={setIsSimulating}
          wsStatus={wsStatus}
          ponds={ponds}
          onSelectPond={setSelectedPond}
          isSettingsOpen={isSettingsOpen}
          setIsSettingsOpen={setIsSettingsOpen}
          onLiveDataRefreshed={async (envCtx, updatedPonds) => {
            if (envCtx) setNwdpContext(envCtx);
            if (Array.isArray(updatedPonds) && updatedPonds.length > 0) setPonds(updatedPonds);
            try {
              const [cData, vData] = await Promise.all([fetchFarmCarbon(), fetchFarmVerification()]);
              setCarbonData(cData);
              setVerificationData(vData);
            } catch (err) {
              console.error(err);
            }
            try {
              setAvailablePonds(await fetchAvailableFarmPonds());
              setAvailablePondsError(null);
            } catch (err) {
              console.error('Failed to refresh available water bodies:', err);
              setAvailablePonds(null);
              setAvailablePondsError('Could not load eligible water bodies. Please refresh the page.');
            }
          }}
        />
      )}

      {/* Main Body View */}
      {activeTab === 'landing' ? (
        <LandingPage onEnterPlatform={() => handleTabChange('dashboard')} />
      ) : (
        <div className="flex w-full min-h-[calc(100vh-60px)] flex-col md:flex-row">
          
          {/* Left Vertical Sidebar */}
          <BioCarbonSidebar
            activeTab={activeTab}
            setActiveTab={handleTabChange}
            darkMode={darkMode}
            onToggleDarkMode={() => setDarkMode((prev) => !prev)}
          />

          {/* Main Dashboard Workspace */}
          <main className="flex-1 w-full p-3 sm:p-5 lg:p-8 overflow-y-auto min-w-0">
            
            {activeTab === 'dashboard' && (
              <div className="space-y-7 lg:space-y-8 max-w-[1720px] mx-auto">
                
                {/* 1. PRIMARY GIS SATELLITE & BHUVAN MAP (Positioned Above Everything Else & Enlarged) */}
                <div className="w-full">
                  <BioCarbonGISMap
                    ponds={ponds}
                    onSelectPond={setSelectedPond}
                    selectedPondId={selectedPond?.pond_id}
                  />
                </div>

                {/* 2. Top Executive KPI Strip: 4 Minimal Non-Redundant Signals with Generous Spacing */}
                <BioCarbonBottomKPIs
                  carbonData={carbonData}
                  verificationData={verificationData}
                  ponds={ponds}
                  onOpenEvidence={() => handleOpenEvidence()}
                  onSelectPond={setSelectedPond}
                />

                {/* 3. Main Operational Workspace: Raceway Fleet Grid (60%) & Intelligence Center (40%) */}
                <div className="flex flex-col lg:flex-row gap-6 lg:gap-7 items-stretch w-full">
                  
                  {/* Cultivation Fleet Quick-Status Raceway Grid (60% width) */}
                  <div className="w-full lg:w-[60%] flex-[6] min-w-0 flex flex-col">
                    <BioCarbonPondFleetGrid
                      ponds={ponds}
                      availablePonds={availablePonds}
                      availablePondsError={availablePondsError}
                      onSelectPond={setSelectedPond}
                      onTogglePond={handlePondActivationChange}
                      selectedPondId={selectedPond?.pond_id}
                    />
                  </div>

                  {/* Right Intelligence & Diagnostics Panel (40% width) */}
                  <div className="w-full lg:w-[40%] flex-[4] min-w-0 flex flex-col">
                    <BioCarbonCommandCenter
                      carbonData={carbonData}
                      verificationData={verificationData}
                      ponds={ponds}
                      nwdpContext={nwdpContext}
                      onOpenEvidence={handleOpenEvidence}
                      onSelectPond={setSelectedPond}
                    />
                  </div>

                </div>

              </div>
            )}

            {activeTab === 'farm_map' && (
              <div className="max-w-7xl mx-auto">
                <FarmMap
                  ponds={ponds}
                  onSelectPond={setSelectedPond}
                  selectedPondId={selectedPond?.pond_id}
                />
              </div>
            )}

            {activeTab === 'remote_sensing' && (
              <div className="max-w-7xl mx-auto">
                <RemoteSensingViewer ponds={ponds} />
              </div>
            )}

            {activeTab === 'passport' && (
              <div className="max-w-7xl mx-auto">
                <CarbonPassportView />
              </div>
            )}

            {activeTab === 'reports' && (
              <div className="max-w-7xl mx-auto">
                <ReportGenerator />
              </div>
            )}

          </main>
        </div>
      )}

      {/* Pond Digital Twin Modal */}
      {selectedPond && (
        <PondDigitalTwin
          pond={ponds.find((p) => p.pond_id === selectedPond.pond_id) || selectedPond}
          onClose={() => setSelectedPond(null)}
          onOpenEvidence={(pId) => handleOpenEvidence(pId, true)}
        />
      )}

      {/* Cross-Source Evidence Modal */}
      {isEvidenceOpen && (
        <EvidenceModal
          pondId={evidencePondId || undefined}
          onClose={() => setIsEvidenceOpen(false)}
        />
      )}

      {/* Guided Walkthrough Bar (hidden on landing page) */}
      {activeTab !== 'landing' && (
        <DemoScenarioWalker
          setActiveTab={handleTabChange}
          onSelectPond={setSelectedPond}
          onOpenEvidence={(pId) => handleOpenEvidence(pId, true)}
          onCloseModals={() => {
            setSelectedPond(null);
            setIsEvidenceOpen(false);
          }}
          ponds={ponds}
        />
      )}

    </div>
  );
}

export default App;
