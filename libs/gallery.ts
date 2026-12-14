import fs from 'fs'
import memoize from 'lodash/memoize.js'
import { DateTime } from 'luxon'
import path from 'path'
import yaml from 'yaml'

import { fetchCloudKitAlbum, isCloudKitAlbumToken } from './apple/cloudkit'
import { Media, MediaInfo, getMediaList } from './apple/media'
import { fetchStream } from './apple/webstream'
import { Config, getConfig } from './blog'
import { BLOG_EXPORT, BLOG_OFFLINE } from './config'
import { fetchGooglePhotosAlbum, isGooglePhotosToken } from './google/photos'
import { getMarkdown } from './markdown'
import { PhotoList, readPhotoList } from './photoLists'
import { isSinglePathSegment } from './utils'

interface AlbumProperties {
  title: string
  description: string
  image: string
  date: string
  token: string
  section?: string
  scientificName?: string
  wikipedia?: string
}

export interface Album {
  name: string
  title: string
  description: string
  image: string
  card: string
  timestamp: number
  token: string
  section?: string
  scientificName?: string
  wikipedia?: string
  content?: string
}

export const parseAlbum = (
  config: Config,
  file: string,
  includeContent = false
): Album | null => {
  try {
    fs.statSync(file)
  } catch {
    return null
  }

  try {
    const name = path.basename(file, '.md')
    const raw = fs.readFileSync(file).toString('utf-8')
    const begin = raw.indexOf('---')
    const end = raw.indexOf('---', begin + 3)
    const {
      title,
      description,
      image,
      date,
      token,
      section,
      scientificName,
      wikipedia
    } = yaml.parse(raw.substring(begin, end)) as AlbumProperties
    const timestamp = DateTime.fromISO(date).toMillis()
    if (!includeContent) {
      return {
        name,
        title,
        description,
        image: `${image}.jpg`,
        card: `${image}.card.jpg`,
        timestamp,
        token,
        section,
        scientificName
      }
    }

    const md = getMarkdown({
      rootURL: `${config.url}/gallery`
    })
    const content = md.render(raw.substring(end + 3).trim())
    return {
      name,
      title,
      description,
      image: `${image}.jpg`,
      card: `${image}.card.jpg`,
      timestamp,
      token,
      section,
      scientificName,
      wikipedia,
      content
    }
  } catch (error) {
    console.warn(`Failed to parse album ${file}`, error)
    return null
  }
}

export const albumDescendingComparison = (album1: Album, album2: Album) => {
  if (album1.timestamp !== album2.timestamp)
    return album2.timestamp - album1.timestamp
  return album2.title.localeCompare(album1.title)
}

export const getAllAlbums = memoize(() => {
  const config = getConfig()
  const base = path.join(process.cwd(), 'contents', 'galleries')
  const paths = fs.readdirSync(base).map((item) => path.join(base, item))
  const albums = paths
    .map((filePath) => parseAlbum(config, filePath, false))
    .filter((p): p is Album => p !== null)
    .sort(albumDescendingComparison)
  return albums
})

/**
 * Duplicate photos (bursts) hidden from an album on the blog, written by
 * scripts/birds-dedupe.ts. The photos stay in Google Photos.
 */
const readHiddenPhotos = (name: string): string[] => {
  const file = path.join(
    process.cwd(),
    'contents',
    'galleries-hidden',
    `${name}.json`
  )
  if (!fs.existsSync(file)) return []
  const list = JSON.parse(fs.readFileSync(file, 'utf8'))
  return Array.isArray(list.hidden) ? list.hidden : []
}

export const getMediaInfoFile = (name: string) =>
  path.join(process.cwd(), 'contents', 'galleries-meta', `${name}.json`)

/**
 * Adds the alt text and camera data saved for an album's photos by
 * scripts/gallery-meta.ts. Ride galleries use the name `ride-<country>`.
 */
export const withMediaInfo = (name: string, medias: Media[]): Media[] => {
  const file = getMediaInfoFile(name)
  if (!fs.existsSync(file)) return medias
  const infos: Record<string, MediaInfo> = JSON.parse(
    fs.readFileSync(file, 'utf8')
  )
  return medias.map((media) =>
    infos[media.guid] ? { ...media, info: infos[media.guid] } : media
  )
}

export interface AlbumMedias extends PhotoList {
  album: Album
}

const fetchPhotos = async ({ name, token }: Album): Promise<PhotoList> => {
  if (BLOG_OFFLINE) return { medias: [], partition: 0 }

  if (isGooglePhotosToken(token)) {
    const medias = await fetchGooglePhotosAlbum(token)
    const hidden = new Set(readHiddenPhotos(name))
    return {
      medias: (medias ?? [])
        .filter((media) => !hidden.has(media.guid))
        .sort((first, second) => first.createdAt - second.createdAt),
      partition: 0
    }
  }

  if (isCloudKitAlbumToken(token)) {
    const cloudKitAlbum = await fetchCloudKitAlbum(token)
    return {
      medias: (cloudKitAlbum?.medias ?? []).sort(
        (first, second) => first.createdAt - second.createdAt
      ),
      partition: cloudKitAlbum?.partition ?? 0
    }
  }

  const stream = await fetchStream(token)
  const medias = stream
    ? getMediaList(stream).sort(
        (first, second) => first.createdAt - second.createdAt
      )
    : []
  return {
    medias,
    partition: stream?.partition ?? 0
  }
}

/**
 * An album's photos from Google Photos or iCloud, oldest first, without the
 * hidden duplicates and with the saved alt text and camera data. `yarn albums`
 * calls it once per album before an export.
 */
export const fetchAlbumPhotos = async (album: Album): Promise<PhotoList> => {
  const { medias, partition } = await fetchPhotos(album)
  return { medias: withMediaInfo(album.name, medias), partition }
}

/**
 * A ride gallery's photos (an iCloud shared album), newest first, with their
 * saved camera data under the name `ride-<country>`.
 */
export const fetchRidePhotos = async (
  country: string,
  token: string
): Promise<PhotoList> => {
  // fetchStream gives null when BLOG_OFFLINE is set
  const stream = await fetchStream(token)
  const medias = stream
    ? getMediaList(stream).sort(
        (first, second) => second.createdAt - first.createdAt
      )
    : []
  return {
    medias: withMediaInfo(`ride-${country}`, medias),
    partition: stream?.partition ?? 0
  }
}

// An export reads the lists `yarn albums` saved, so a page and its
// /photos/<name>.json file hold the same photos. Anything else (next dev,
// next build) fetches them.
const loadPhotos = (name: string, fetchList: () => Promise<PhotoList>) =>
  BLOG_EXPORT ? Promise.resolve(readPhotoList(name)) : fetchList()

const loadAlbum = async (name: string): Promise<AlbumMedias | null> => {
  if (!isSinglePathSegment(name)) {
    return null
  }

  const config = getConfig()
  const base = path.join(process.cwd(), 'contents', 'galleries')
  const file = path.join(base, `${name}.md`)
  const album = parseAlbum(config, file, true)
  if (!album) {
    return null
  }

  const photos = await loadPhotos(name, () => fetchAlbumPhotos(album))
  return { album, ...photos }
}

export const getAlbum = memoize((name: string): Promise<AlbumMedias | null> => {
  const promise = loadAlbum(name)
  promise.catch(() => {
    getAlbum.cache.delete(name)
  })
  return promise
})

/** A ride gallery's photos, newest first. */
export const getRidePhotos = memoize(
  (country: string, token: string): Promise<PhotoList> => {
    const promise = loadPhotos(`ride-${country}`, () =>
      fetchRidePhotos(country, token)
    )
    promise.catch(() => {
      getRidePhotos.cache.delete(country)
    })
    return promise
  }
)
