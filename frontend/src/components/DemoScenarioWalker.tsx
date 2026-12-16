import React, { useState } from 'react';
import { ChevronRight, ChevronLeft, Sparkles, X } from 'lucide-react';
import type { Pond } from '../types';

interface DemoScenarioWalkerProps {
  setActiveTab: (tab: string) => void;
  onSelectPond: (pond: Pond | null) => void;
  onOpenEvidence: (pondId?: string) => void;
  onCloseModals?: () => void;
  ponds: Pond[];
}

export const DemoScenarioWalker: React.FC<DemoScenarioWalkerProps> = ({
  setActiveTab,
  onSelectPond,
  onOpenEvidence,
  onCloseModals,
  ponds
}) => {
  const [currentStep, setCurrentStep] = useState<number>(0);
  const [isOpen, setIsOpen] = useState<boolean>(false);

  const steps = [
    {
      title: 'Step 1: Dashboard Overview',
      desc: 'Observe live local pond telemetry, Net CO₂ removal, and MRV Verification Confidence.',
      action: () => {
        onCloseModals?.();
        setActiveTab('dashboard');
      }
    },
    {
      title: 'Step 2: Local Water Bodies & Twin',
      desc: 'View the 6 discovered local ponds & lakes and inspect their satellite boundaries.',
      action: () => {
        onCloseModals?.();
        setActiveTab('farm_map');
      }
    },
    {
      title: 'Step 3: Inspect Critical Anomaly Pond',
      desc: 'Inspect P04: elevated pH (9.3), thermal spike (31.8°C), and biomass stress.',
      action: () => {
        onCloseModals?.();
        setActiveTab('farm_map');
        const p04 = ponds.find((p) => p.pond_id === 'P04') || ponds[0];
        onSelectPond(p04);
      }
    },
    {
      title: 'Step 4: Multi-Source Evidence',
      desc: 'Compare IoT Sensor, Copernicus Sentinel-2 spectral proxy, and RandomForest ML agreement.',
      action: () => {
        onCloseModals?.();
        onOpenEvidence('P04');
      }
    },
    {
      title: 'Step 5: MRV Carbon Report',
      desc: 'Review CO₂ sequestration estimates and export an audit-ready HTML report.',
      action: () => {
        onCloseModals?.();
        setActiveTab('reports');
      }
    },
    {
      title: 'Step 6: Digital Carbon Passport',
      desc: 'Generate a cryptographically hashed Digital Carbon Passport.',
      action: () => {
        onCloseModals?.();
        setActiveTab('passport');
      }
    }
  ];

  if (!isOpen) {
    return (
      <button
        onClick={() => setIsOpen(true)}
        className="fixed bottom-3 right-3 sm:bottom-6 sm:right-6 z-50 px-3 sm:px-4 py-2.5 bg-gradient-to-r from-[#6b8e23] to-[#84a948] text-slate-950 font-bold text-xs rounded-full shadow-lg shadow-[#6b8e23]/30 flex items-center space-x-2 hover:scale-105 transition-transform cursor-pointer"
      >
        <Sparkles className="w-4 h-4" />
        <span>Guided Walkthrough</span>
      </button>
    );
  }

  const step = steps[currentStep];
  const isFirst = currentStep === 0;
  const isLast = currentStep === steps.length - 1;

  const handleNext = () => {
    if (isLast) return;
    const nextIdx = currentStep + 1;
    setCurrentStep(nextIdx);
    steps[nextIdx].action();
  };

  const handlePrev = () => {
    if (isFirst) return;
    const prevIdx = currentStep - 1;
    setCurrentStep(prevIdx);
    steps[prevIdx].action();
  };

  return (
    <div className="fixed bottom-3 sm:bottom-6 inset-x-3 sm:inset-x-4 max-w-2xl mx-auto z-50 glass-panel-glow rounded-2xl p-3 sm:p-4 border border-[#708238]/60 bg-[#0d140b]/95 shadow-2xl">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4">
        <div className="flex items-center space-x-3 min-w-0">
          <div className="w-8 h-8 rounded-xl bg-[#84a948] text-slate-950 flex items-center justify-center font-mono font-bold text-xs">
            {currentStep + 1}/{steps.length}
          </div>
          <div className="min-w-0">
            <h4 className="text-xs font-bold text-white font-mono flex items-center gap-1">
              <span className="truncate">{step.title}</span>
            </h4>
            <p className="text-[11px] text-slate-300 line-clamp-1">{step.desc}</p>
          </div>
        </div>

        <div className="flex items-center justify-end space-x-2">
          <button
            onClick={handlePrev}
            disabled={isFirst}
            aria-label="Previous walkthrough step"
            className="p-1.5 rounded-lg bg-[#182313] text-slate-300 hover:bg-[#283618] disabled:opacity-35 disabled:cursor-not-allowed disabled:hover:bg-[#182313] text-xs cursor-pointer"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>

          <button
            onClick={handleNext}
            disabled={isLast}
            aria-label="Next walkthrough step"
            className="px-3 py-1.5 bg-[#84a948] hover:bg-[#99b83c] disabled:opacity-35 disabled:cursor-not-allowed disabled:hover:bg-[#84a948] text-slate-950 font-bold text-xs rounded-lg flex items-center space-x-1 cursor-pointer"
          >
            <span>Next</span>
            <ChevronRight className="w-3.5 h-3.5" />
          </button>

          <button
            onClick={() => setIsOpen(false)}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );
};
