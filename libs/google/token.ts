/**
 * A Google Photos shared album token: the share path after `/share/`,
 * `<albumId>?key=<key>`. Apart from photos.ts so the browser code can tell a
 * Google album (lasting image URLs) from an iCloud one (signed URLs that
 * expire) without bundling the album reader.
 */
export const GooglePhotosTokenPattern = /^(AF1Qip[\w-]{20,})\?key=([\w-]{10,})$/

export const isGooglePhotosToken = (token: unknown): token is string =>
  typeof token === 'string' && GooglePhotosTokenPattern.test(token)
