// The company profile: what the company does, its slogan, mission, website and brand. Every teammate reads it.
// Used when a company is founded and in Settings.
export type Brand = { colors?: string[]; voice?: string; logo?: string };
export type CompanyProfile = { about: string; slogan: string; mission: string; brief: string; website: string; brand: Brand };

export const emptyProfile = (): CompanyProfile => ({ about: '', slogan: '', mission: '', brief: '', website: '', brand: { colors: [] } });
export const profileOf = (c: any): CompanyProfile => ({
  about: c?.about ?? '', slogan: c?.slogan ?? '', mission: c?.mission ?? '', brief: c?.brief ?? '', website: c?.website ?? '',
  brand: { colors: c?.brand?.colors ?? [], voice: c?.brand?.voice ?? '', ...(c?.brand?.logo ? { logo: c.brand.logo } : {}) },
});

const MAX_COLORS = 6;

export function CompanyProfileFields({ value, onChange }: { value: CompanyProfile; onChange: (next: CompanyProfile) => void }) {
  const set = (patch: Partial<CompanyProfile>) => onChange({ ...value, ...patch });
  const colors = value.brand.colors ?? [];
  const setColors = (next: string[]) => set({ brand: { ...value.brand, colors: next } });
  return <>
    <label>Website<input className="field" dir="auto" value={value.website} maxLength={300} placeholder="e.g. lanterntea.com" inputMode="url" onChange={(e) => set({ website: e.target.value })} /></label>
    <label>What it does<textarea className="field" dir="auto" rows={2} value={value.about} maxLength={400} placeholder="What you make and who it is for." onChange={(e) => set({ about: e.target.value })} /></label>
    <label>Slogan<input className="field" dir="auto" value={value.slogan} maxLength={120} placeholder="e.g. Tea worth slowing down for." onChange={(e) => set({ slogan: e.target.value })} /></label>
    <label>Mission<textarea className="field" dir="auto" rows={2} value={value.mission} maxLength={400} placeholder="Why the company exists." onChange={(e) => set({ mission: e.target.value })} /></label>
    <label>Business brief<textarea className="field" dir="auto" rows={8} value={value.brief} maxLength={6000} placeholder="Offer, customers, rivals, key facts, priorities. Every teammate reads this before every task." onChange={(e) => set({ brief: e.target.value })} /></label>
    <label>Brand voice<input className="field" dir="auto" value={value.brand.voice ?? ''} maxLength={200} placeholder="e.g. warm, calm and a little playful" onChange={(e) => set({ brand: { ...value.brand, voice: e.target.value } })} /></label>
    <div className="brand-colors">
      <span>Brand colors</span>
      <div className="row wrap">
        {colors.map((c, i) => <span key={i} className="brand-color">
          <input type="color" value={c} aria-label={`Brand color ${i + 1}`} onChange={(e) => setColors(colors.map((x, k) => (k === i ? e.target.value : x)))} />
          <button type="button" className="x" aria-label={`Remove brand color ${i + 1}`} onClick={() => setColors(colors.filter((_, k) => k !== i))}>✕</button>
        </span>)}
        {colors.length < MAX_COLORS && <button type="button" className="btn small" onClick={() => setColors([...colors, '#3fb5a8'])}>+ Color</button>}
      </div>
    </div>
  </>;
}
