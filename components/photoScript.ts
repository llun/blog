// Album photos fade in over their shimmer once they load. MediaImage does that
// from onLoad, but only after React has hydrated the page, so on a slow phone
// photos that had loaded stayed hidden until the scripts ran. This listener
// (load does not bubble, so it listens in the capture phase) marks each album
// image as it loads, before React is ready; Medias.css shows marked images.
// Only photos whose URLs are in the page (Google Photos albums) load that
// early: iCloud albums get theirs after React starts.
//
// Sent as its source text, inline in <head>: it must not use anything from
// outside its body.
const script = () => {
  document.addEventListener(
    'load',
    (event) => {
      const target = event.target as Element | null
      if (target?.classList?.contains('media-image-img')) {
        target.setAttribute('data-loaded', '')
      }
    },
    true
  )
}

export const PHOTO_SCRIPT = `(${script.toString()})()`
