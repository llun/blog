/**
 * Google Photos base URLs take a size suffix: `=w800-h800` fits the photo in
 * an 800 px box (never upscaled), and `-rw` asks for WebP, about half the
 * bytes of the JPEG. Kept apart from photos.ts so the browser bundle gets the
 * sizes without the album reader.
 */
export const ImageHost = 'https://lh3.googleusercontent.com/'
const ThumbnailBox = 800
export const ThumbnailSize = `=w${ThumbnailBox}-h${ThumbnailBox}-rw`
export const LargeSize = '=w2400-h2400'

/** The base URL, without its size suffix (`=w800-h800`, `=w800-h800-rw`). */
export const googlePhotosBaseUrl = (url: string) =>
  url.replace(/=w\d+-h\d+(?:-rw)?$/, '')

const ThumbnailBoxes = [400, 600, ThumbnailBox]

/**
 * A srcset for a Google Photos thumbnail shown in a square tile that crops it
 * (object-fit: cover). Each copy is described by its shorter side, the side
 * that has to fill the tile, so the browser picks the smallest copy that still
 * covers the tile at the screen's pixel density. The largest copy is the
 * ThumbnailSize default, so no tile loads more than before.
 */
export const thumbnailSrcSet = (
  url: string | undefined,
  width: number,
  height: number
) => {
  if (!url?.startsWith(ImageHost) || !url.endsWith(ThumbnailSize)) {
    return undefined
  }
  if (!(width > 0) || !(height > 0)) return undefined
  const base = url.slice(0, -ThumbnailSize.length)
  const longSide = Math.max(width, height)
  const ratio = Math.min(width, height) / longSide
  const candidates = new Map<number, string>()
  for (const box of ThumbnailBoxes) {
    const shortSide = Math.max(1, Math.round(Math.min(box, longSide) * ratio))
    // A photo smaller than the box comes back at its own size: keep one copy
    if (!candidates.has(shortSide)) {
      candidates.set(shortSide, `${base}=w${box}-h${box}-rw ${shortSide}w`)
    }
  }
  return [...candidates.values()].join(', ')
}

// Tile widths in Medias.css: one column below md, three to lg, then five in
// the 1024 px wide page; every thirteenth tile spans two columns from md
export const TileSizes =
  '(min-width: 64rem) 192px, (min-width: 48rem) calc((100vw - 48px) / 3), calc(100vw - 32px)'
export const WideTileSizes =
  '(min-width: 64rem) 392px, (min-width: 48rem) calc((200vw - 72px) / 3), calc(100vw - 32px)'
// The viewer's thumbnail strip (MediaViewer.css), inside a 2 px border
export const StripSizes = '(min-width: 48rem) 68px, 48px'
