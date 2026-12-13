// Album photos fade in over their shimmer once loaded. React does that from
// onLoad, but only after the page has hydrated, so on a slow phone loaded
// photos stayed hidden until the JavaScript ran. This capture listener (load
// does not bubble) marks each grid image as it loads, before React is ready;
// Medias.css shows marked images.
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
