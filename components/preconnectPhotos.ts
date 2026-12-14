import { preconnect } from 'react-dom'

import { PhotoApiHost } from '../libs/apple/media'
import { isGooglePhotosToken } from '../libs/google/photos'
import { ImageHost } from '../libs/google/sizes'

/**
 * Opens the connection for an album grid's first request while the page is
 * still loading: Google Photos serves the images itself, iCloud albums first
 * ask the photo API for signed URLs (a CORS request, so anonymous).
 */
export const preconnectPhotos = (token: string) => {
  if (isGooglePhotosToken(token)) {
    preconnect(ImageHost.replace(/\/+$/, ''))
  } else {
    preconnect(PhotoApiHost, { crossOrigin: 'anonymous' })
  }
}
