// Ride map markers are 32 px squares: scripts/optimize-images.ts writes a
// 64 px WebP of each video poster next to its other copies in /_img (see
// OPTIMIZED_DIR in libs/images.ts, which can't be imported here: it reads the
// file system and this runs in the browser).
export const MARKER_SIZE = 64
export const MARKER_FILE = 'marker.webp'

export const getMarkerUrl = (poster: string) =>
  `/_img${poster}/${MARKER_FILE}`
