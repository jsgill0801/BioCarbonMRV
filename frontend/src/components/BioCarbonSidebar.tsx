import React from 'react';
import {
  Building2,
  Activity,
  BarChart3,
  FileText,
  Box,
  Moon,
  Sun,
  Leaf
} from 'lucide-react';

interface BioCarbonSidebarProps {
  activeTab: string;
  setActiveTab: (tab: string) => void;
  darkMode: boolean;
  onToggleDarkMode: () => void;
}

export const BioCarbonSidebar: React.FC<BioCarbonSidebarProps> = ({
  activeTab,
  setActiveTab,
  darkMode,
  onToggleDarkMode
}) => {
  const menuItems = [
    { id: 'dashboard', label: 'Live Dashboard', icon: Activity },
    { id: 'farm_map', label: 'Ponds & Twin', icon: Building2 },
    { id: 'remote_sensing', label: 'Remote Sensing', icon: BarChart3 },
    { id: 'passport', label: 'Carbon Passport', icon: Box },
    { id: 'reports', label: 'MRV Reports', icon: FileText },
  ];

  return (
    <aside className="w-full md:w-56 md:h-[calc(100vh-60px)] bg-[#080c08] border-b md:border-b-0 md:border-r border-[#283618]/70 p-2 md:p-3 flex md:flex-col items-center md:items-stretch justify-between sticky top-[60px] z-40 select-none flex-shrink-0">
      {/* Upper Sidebar Navigation Menu List */}
      <div className="min-w-0 flex-1 md:flex-none">
        <span className="hidden md:block text-[10px] font-mono font-bold text-slate-500 uppercase tracking-widest px-3 mb-2">
          Platform Views
        </span>

        <div className="flex gap-1 overflow-x-auto md:block md:space-y-1">
          {menuItems.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;

            return (
              <button
                key={item.id}
                onClick={() => setActiveTab(item.id)}
                className={`w-auto md:w-full shrink-0 flex items-center space-x-2 md:space-x-3 px-3 md:px-3.5 py-2.5 rounded-xl text-xs font-semibold transition-all cursor-pointer ${
                  isActive
                    ? 'bg-gradient-to-r from-[#283618] to-[#1c2710] text-[#d9ed92] border border-[#708238]/60 shadow-lg shadow-[#283618]/30'
                    : 'text-slate-400 hover:text-slate-200 hover:bg-[#151f11]/70'
                }`}
              >
                <Icon className={`w-4 h-4 ${isActive ? 'text-[#d9ed92]' : 'text-slate-400'}`} />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Bottom Controls & Callout Card */}
      <div className="flex items-center md:block md:space-y-3 md:pt-4 md:border-t border-[#283618]/60">
        {/* Dark / Light Mode Toggle Switch */}
        <div
          onClick={onToggleDarkMode}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              onToggleDarkMode();
            }
          }}
          aria-label={darkMode ? 'Switch to light mode' : 'Switch to dark mode'}
          className="flex shrink-0 items-center justify-between gap-2 md:gap-0 px-2 md:px-3.5 py-2 md:bg-[#12190f] rounded-xl md:border md:border-[#283618] hover:border-[#708238]/60 text-xs cursor-pointer transition-colors"
        >
          <div className="hidden md:flex items-center space-x-2 text-slate-300 font-medium">
            {darkMode ? (
              <Moon className="w-3.5 h-3.5 text-[#a3be8c]" />
            ) : (
              <Sun className="w-3.5 h-3.5 text-amber-400" />
            )}
            <span>{darkMode ? 'Dark Mode' : 'Light Mode'}</span>
          </div>

          <div
            className={`w-9 h-5 rounded-full p-0.5 transition-colors relative ${
              darkMode ? 'bg-[#708238]' : 'bg-amber-500'
            }`}
          >
            <div
              className={`w-4 h-4 rounded-full bg-white transition-transform ${
                darkMode ? 'translate-x-4' : 'translate-x-0'
              }`}
            />
          </div>
        </div>

        {/* Bottom Callout Card */}
        <div className="relative hidden md:block rounded-2xl p-3.5 bg-gradient-to-b from-[#162013] to-[#0c130b] border border-[#283618] overflow-hidden shadow-xl">
          <div className="absolute top-0 right-0 p-2 opacity-10">
            <Leaf className="w-16 h-16 text-[#a3be8c]" />
          </div>

          <div className="relative z-10">
            <div className="w-6 h-6 rounded-lg bg-[#283618] border border-[#708238]/60 flex items-center justify-center mb-2">
              <Leaf className="w-3.5 h-3.5 text-[#d9ed92]" />
            </div>
            <p className="text-[11px] text-slate-300 font-medium leading-snug">
              From algae growth to verified carbon impact.
            </p>
          </div>
        </div>
      </div>
    </aside>
  );
};
