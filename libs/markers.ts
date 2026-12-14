import { OPTIMIZED_DIR } from './imageDirs'

// Ride map markers show each video's poster in a 28 px square that the map
// scales up to 2.6 times as it zooms in (getMarkerScale in RideMap.tsx), so
// about 73 px at the closest zoom: 160 px keeps them sharp on 2x screens.
// scripts/optimize-images.ts writes the copies; the size is in the file name,
// so a new size never reuses an old copy.
export const MARKER_SIZE = 160
export const MARKER_FILE = `marker-${MARKER_SIZE}.webp`

export const getMarkerUrl = (poster: string) =>
  `/${OPTIMIZED_DIR}${poster}/${MARKER_FILE}`
