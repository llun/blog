import fs from 'fs'
import memoize from 'lodash/memoize.js'
import { DateTime } from 'luxon'
import path from 'path'
import yaml from 'yaml'

import { fetchCloudKitAlbum, isCloudKitAlbumToken } from './apple/cloudkit'
import { Media, MediaInfo, getMediaList } from './apple/media'
import { fetchStream } from './apple/webstream'
import { Config, getConfig } from './blog'
import { BLOG_OFFLINE } from './config'
import { fetchGooglePhotosAlbum, isGooglePhotosToken } from './google/photos'
import { getMarkdown } from './markdown'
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

export interface AlbumMedias {
  album: Album
  medias: Media[]
  partition: number
}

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

  // MEASUREMENT ONLY (not for merge): real album data dumped on the Mac
  const fixtures = process.env.BLOG_FIXTURES
  if (fixtures) {
    const file = path.join(fixtures, `album-${name}.json`)
    if (fs.existsSync(file)) {
      const { medias, partition } = JSON.parse(fs.readFileSync(file, 'utf8'))
      return { album, medias, partition }
    }
  }

  if (BLOG_OFFLINE) return { album, medias: [], partition: 0 }

  const token = album.token
  if (isGooglePhotosToken(token)) {
    const medias = await fetchGooglePhotosAlbum(token)
    const hidden = new Set(readHiddenPhotos(name))
    return {
      album,
      medias: (medias ?? [])
        .filter((media) => !hidden.has(media.guid))
        .sort((first, second) => first.createdAt - second.createdAt),
      partition: 0
    }
  }

  if (isCloudKitAlbumToken(token)) {
    const cloudKitAlbum = await fetchCloudKitAlbum(token)
    return {
      album,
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
    album,
    medias,
    partition: stream?.partition ?? 0
  }
}

export const getAlbum = memoize((name: string): Promise<AlbumMedias | null> => {
  const promise = loadAlbum(name).then(
    (data) => data && { ...data, medias: withMediaInfo(name, data.medias) }
  )
  promise.catch(() => {
    getAlbum.cache.delete(name)
  })
  return promise
})
