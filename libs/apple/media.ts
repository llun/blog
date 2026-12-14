import { AssetsRequest } from '../../app/api/apple/route'
import { getCloudKitRecordNames, isCloudKitAlbumToken } from './cloudkit'
import { Assets, Stream, VideoPosterDerivative } from './webstream'

/**
 * Alt text and camera data of one photo, saved by scripts/gallery-meta.ts in
 * contents/galleries-meta. Every field is optional: a screenshot has no camera
 * and a phone has no lens name.
 */
export interface MediaInfo {
  alt?: string
  camera?: string
  lens?: string
  /** Millimetres; the 35 mm equivalent for a phone */
  focal?: number
  aperture?: number
  /** Seconds as cameras show them: "1/640", or "0.8" for a slow one */
  shutter?: string
  iso?: number
  /** Local time where the photo was taken: "2025-04-18T18:16:29" */
  taken?: string
}

export interface Media {
  createdAt: number
  type: 'video' | 'photo'
  width: number
  height: number
  caption: string
  info?: MediaInfo
  derivatives: {
    [key: string]: {
      checksum: string
      url?: string
    }
  }
  guid: string
}

/** What the photo shows: the owner's own caption, else the saved alt text. */
export const getDescription = (media: Media) =>
  media.caption?.trim() || media.info?.alt

export function getMediaList(stream: Stream): Media[] {
  return stream.photos.map((photo) => {
    if ('mediaAssetType' in photo) {
      const poster = photo.derivatives[VideoPosterDerivative]
      return {
        createdAt: new Date(photo.dateCreated).getTime(),
        type: 'video',
        width: poster.width,
        height: poster.height,
        caption: photo.caption,
        derivatives: Object.keys(photo.derivatives).reduce((out, item) => {
          out[item] = { checksum: photo.derivatives[item].checksum }
          return out
        }, {}),
        guid: photo.photoGuid
      } as Media
    }

    return {
      createdAt: new Date(photo.dateCreated).getTime(),
      type: 'photo',
      width: photo.width,
      height: photo.height,
      caption: photo.caption,
      derivatives: Object.keys(photo.derivatives).reduce((out, item) => {
        out[item] = { checksum: photo.derivatives[item].checksum }
        return out
      }, {}),
      guid: photo.photoGuid
    } as Media
  })
}

// Signs iCloud photo URLs for the browser (next.llun.dev/api/apple/)
export const PhotoApiHost = (
  process.env.NEXT_PUBLIC_API_HOST ?? 'https://next.llun.dev'
).replace(/\/+$/, '')

export async function proxyAssetsUrl(
  partition: number,
  token: string,
  medias: Media[]
): Promise<Assets | null> {
  const url =
    process.env.NODE_ENV === 'production'
      ? `${PhotoApiHost}/api/apple/`
      : `http://${globalThis.location.host}/api/apple/`
  const body: AssetsRequest = {
    partition,
    token,
    // CloudKit albums look up the records that hold each derivative
    photoGuids: isCloudKitAlbumToken(token)
      ? getCloudKitRecordNames(medias)
      : medias.map((media) => media.guid)
  }
  const response = await fetch(url, {
    body: JSON.stringify(body),
    method: 'POST'
  })
  if (response.status !== 200) return null
  return response.json()
}

export function mergeMediaAssets(medias: Media[], assets: Assets) {
  for (const media of medias) {
    const values = Object.values(media.derivatives)
    for (const value of values) {
      const item = assets.items[value.checksum]
      if (!item || !assets.locations[item.url_location]) continue
      const scheme = assets.locations[item.url_location].scheme
      const host = assets.locations[item.url_location].hosts[0]
      const prefix = `${scheme}://${host}`
      const url = `${prefix}${item.url_path}`
      value.url = url
    }
  }
}
