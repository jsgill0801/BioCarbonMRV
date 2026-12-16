import { ArrowRight, Database, MapPin, Waves } from 'lucide-react';

interface LandingPageProps {
  onEnterPlatform: () => void;
}

const evidenceCards = [
  {
    icon: MapPin,
    title: 'Search water bodies',
    description: 'Find mapped lakes and other water bodies by name or browse around a location.',
  },
  {
    icon: Database,
    title: 'Check the source data',
    description: 'Review whether usable Sentinel-2 pixels and enough historical observations are available.',
  },
  {
    icon: Waves,
    title: 'Inspect the evidence',
    description: 'See water-masked spectral indices with their source dates and clearly labelled model output.',
  },
];

export const LandingPage = ({ onEnterPlatform }: LandingPageProps) => (
  <main className="min-h-screen overflow-hidden bg-[#06090a] text-slate-100">
    <section className="relative flex min-h-[72vh] items-center justify-center px-4 py-20 text-center sm:px-8">
      <img
        src="/hero_green_algae.jpg"
        alt=""
        aria-hidden="true"
        className="absolute inset-0 h-full w-full object-cover opacity-35"
      />
      <div className="absolute inset-0 bg-gradient-to-b from-[#06090a]/65 via-[#06090a]/75 to-[#06090a]" />

      <div className="relative z-10 mx-auto max-w-4xl">
        <p className="mb-5 inline-flex rounded-full border border-[#708238]/60 bg-[#1b250e]/90 px-4 py-2 text-xs font-semibold tracking-wide text-[#d9ed92]">
          PUBLIC WATER-BODY DATA CATALOG
        </p>
        <h1 className="text-4xl font-extrabold leading-tight tracking-tight sm:text-6xl">
          Explore lakes with
          <span className="block bg-gradient-to-r from-[#84a948] via-[#a3be8c] to-[#d9ed92] bg-clip-text text-transparent">
            satellite evidence.
          </span>
        </h1>
        <p className="mx-auto mt-6 max-w-2xl text-base leading-relaxed text-slate-200 sm:text-lg">
          Search or browse mapped water bodies, then check whether public Sentinel-2 imagery contains enough
          usable observations for this catalog.
        </p>
        <button
          type="button"
          onClick={onEnterPlatform}
          className="mt-9 inline-flex min-h-12 items-center justify-center gap-3 rounded-2xl bg-[#84a948] px-6 py-3 font-bold text-slate-950 transition-colors hover:bg-[#a3be8c] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#d9ed92]"
        >
          Open the water-body catalog
          <ArrowRight className="h-5 w-5" aria-hidden="true" />
        </button>
      </div>
    </section>

    <section className="mx-auto grid max-w-6xl gap-4 px-4 pb-14 sm:grid-cols-3 sm:px-8">
      {evidenceCards.map(({ icon: Icon, title, description }) => (
        <article key={title} className="rounded-2xl border border-[#283618] bg-[#0c140c] p-5 sm:p-6">
          <Icon className="mb-4 h-6 w-6 text-[#a3be8c]" aria-hidden="true" />
          <h2 className="font-bold text-white">{title}</h2>
          <p className="mt-2 text-sm leading-relaxed text-slate-400">{description}</p>
        </article>
      ))}
    </section>

    <aside className="mx-auto mb-12 max-w-6xl px-4 sm:px-8">
      <div className="rounded-2xl border border-amber-900/50 bg-amber-950/20 p-5 text-sm leading-relaxed text-amber-100/90 sm:px-6">
        <strong className="text-amber-100">What this catalog does not claim:</strong> spectral indices and an
        NDCI forecast are not calibrated chlorophyll-a, turbidity, biomass, or CO₂ measurements. Those outputs
        remain unavailable without lake-specific calibration and independent validation.
      </div>
    </aside>
  </main>
);
