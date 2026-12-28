export interface ChartEntry {
  id: string
  name: string
  uri: string
}

export const CHARTS: ChartEntry[] = [
  { id: "top-50-global", name: "Top 50 - Global", uri: "spotify:playlist:37i9dQZEVXbMDoHDwVN2tF" },
  { id: "top-50-usa", name: "Top 50 - USA", uri: "spotify:playlist:37i9dQZEVXbLRQDuF5jeBp" },
  { id: "top-songs-global", name: "Top Songs - Global", uri: "spotify:playlist:37i9dQZEVXbNG2KDcFcKOF" },
  { id: "todays-top-hits", name: "Today's Top Hits", uri: "spotify:playlist:37i9dQZF1DXcBWIGoYBM5M" },
]
