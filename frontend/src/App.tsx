import { useEffect, useState } from 'react';
import { BioCarbonNavbar } from './components/BioCarbonNavbar';
import { BioCarbonSidebar } from './components/BioCarbonSidebar';
import { LandingPage } from './components/LandingPage';
import { WaterBodyCatalog } from './components/WaterBodyCatalog';

export function App() {
  const [activeTab, setActiveTab] = useState('landing');
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [darkMode, setDarkMode] = useState(() => {
    if (typeof window !== 'undefined') {
      return localStorage.getItem('biocarbon_theme') !== 'light';
    }
    return true;
  });

  useEffect(() => {
    document.documentElement.classList.toggle('light-mode', !darkMode);
    localStorage.setItem('biocarbon_theme', darkMode ? 'dark' : 'light');
  }, [darkMode]);

  const handleTabChange = (tab: string) => {
    setActiveTab(tab);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  return (
    <div className={`min-h-screen bg-dark-olive-algae text-slate-100 font-sans overflow-x-hidden ${activeTab !== 'landing' ? 'pb-10' : ''}`}>
      {activeTab !== 'landing' && (
        <BioCarbonNavbar
          activeTab={activeTab}
          setActiveTab={handleTabChange}
          isSettingsOpen={isSettingsOpen}
          setIsSettingsOpen={setIsSettingsOpen}
        />
      )}

      {activeTab === 'landing' ? (
        <LandingPage onEnterPlatform={() => handleTabChange('dashboard')} />
      ) : (
        <div className="flex w-full min-h-[calc(100vh-60px)] flex-col md:flex-row">
          <BioCarbonSidebar
            activeTab={activeTab}
            setActiveTab={handleTabChange}
            darkMode={darkMode}
            onToggleDarkMode={() => setDarkMode((previous) => !previous)}
          />
          <main className="min-w-0 flex-1 overflow-y-auto p-3 sm:p-5 lg:p-8">
            {activeTab === 'dashboard' ? (
              <WaterBodyCatalog />
            ) : (
              <section className="mx-auto mt-8 max-w-3xl rounded-3xl border border-[#283618] bg-[#0c140c] p-6 sm:p-8">
                <h1 className="text-lg font-bold text-white">This view is paused</h1>
                <p className="mt-2 text-sm leading-relaxed text-slate-400">
                  Biomass, carbon and verification reports are hidden until a lake-specific chlorophyll calibration
                  and independent validation data are available. Use the water-body catalog to inspect verified
                  satellite history and spectral indices.
                </p>
                <button
                  type="button"
                  onClick={() => handleTabChange('dashboard')}
                  className="mt-5 rounded-xl bg-[#84a948] px-4 py-2 text-xs font-bold text-slate-950"
                >
                  Open water-body catalog
                </button>
              </section>
            )}
          </main>
        </div>
      )}
    </div>
  );
}

export default App;
