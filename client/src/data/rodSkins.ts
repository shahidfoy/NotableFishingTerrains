// Rod finishes: how the rod looks, never how it fishes (casting range and line strength come from
// the rod tier in content.ts). Ids are saved, so keep them stable. Built in player/Player.ts.

export interface RodSkin {
  id: string;
  name: string;
  info: string;
  handle: string;
  reel: string;
  blank: string;
  tip: string;
  /** A glowing bead at the very tip, for finishes that want one. */
  glow?: string;
  /** Sold in the GRAM shop under this externalProductId (data/gram.ts). */
  gram?: string;
}

export const ROD_SKINS: RodSkin[] = [
  { id: 'classic', name: 'Classic finish', info: 'Varnished cane and a hand-me-down reel', handle: '#6b4a2b', reel: '#3a3f44', blank: '#caa36a', tip: '#d9b77a' },
  {
    id: 'tidecaller', name: 'Tidecaller Rod', info: 'Pearl-teal blank, gilded reel, a tip that glows like sea foam',
    handle: '#1f3b5a', reel: '#e0b440', blank: '#5fc9c0', tip: '#bff3ea', glow: '#9ff7ff', gram: 'tidecaller_rod',
  },
];

export const ROD_SKIN_BY_ID: Record<string, RodSkin> = Object.fromEntries(ROD_SKINS.map((r) => [r.id, r]));
