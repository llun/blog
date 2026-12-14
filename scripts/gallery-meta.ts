/**
 * Saves what the photo viewer's information panel shows: each photo's camera
 * data and alt text, in contents/galleries-meta/<album>.json keyed by photo
 * id. Nothing in iCloud or Google Photos changes. An album is a file name in
 * contents/galleries, or ride-netherlands, ride-singapore, ride-slovenia.
 *
 *   yarn gallery:meta exif <album...>|--all
 *     Reads the camera fields from the start of each photo not read before.
 *     The files also hold GPS position, which is never read or saved.
 *
 *   yarn gallery:meta sheets <album...>|--all
 *     Writes the photos with no alt text yet as numbered sheets to
 *     .cache/gallery-meta/<album>/ for a model to describe, following
 *     scripts/gallery-alt-prompt.md.
 *
 *   yarn gallery:meta alt <album...>|--all
 *     Saves the alt text from the alt-*.json files the models wrote in that
 *     folder ({"<photo number>": "<alt text>"}) and lists what is missing.
 */
import fs from 'fs'
import path from 'path'
import sharp from 'sharp'

import {
  fetchCloudKitAssets,
  getCloudKitRecordNames,
  isCloudKitAlbumToken
} from '../libs/apple/cloudkit'
import {
  Media,
  MediaInfo,
  getMediaList,
  mergeMediaAssets
} from '../libs/apple/media'
import {
  VideoPosterDerivative,
  fetchAssetsUrl,
  fetchStream
} from '../libs/apple/webstream'
import {
  NETHERLANDS_ALBUM_TOKEN,
  SINGAPORE_ALBUM_TOKEN,
  SLOVENIA_ALBUM_TOKEN
} from '../libs/config'
import { getAlbum, getAllAlbums, getMediaInfoFile } from '../libs/gallery'
import { isGooglePhotosToken } from '../libs/google/photos'
import { googlePhotosBaseUrl } from '../libs/google/sizes'

const Root = process.cwd()
const CacheDir = path.join(Root, '.cache', 'gallery-meta')

// The ride pages keep their tokens in app/(header)/tags/ride: a new country
// needs a line here too
const Rides: Record<string, string> = {
  'ride-netherlands': NETHERLANDS_ALBUM_TOKEN,
  'ride-singapore': SINGAPORE_ALBUM_TOKEN,
  'ride-slovenia': SLOVENIA_ALBUM_TOKEN
}

// EXIF sits at the start of a JPEG, before the picture itself
const ExifBytes = 256 * 1024
const Concurrency = 6
// iCloud URLs are signed for about an hour, so they are fetched per batch
const UrlBatch = 24
const TileSize = 512
const Columns = 3
const SheetPhotos = 9
const MaxAltLength = 120

interface Exif {
  make?: string
  model?: string
  lens?: string
  focal?: number
  focal35?: number
  aperture?: number
  exposure?: [number, number]
  iso?: number
  taken?: string
}

/** The camera fields of a JPEG's EXIF block. A file cut short still works. */
export const readExif = (jpeg: Buffer): Exif | null => {
  try {
    if (jpeg.readUInt16BE(0) !== 0xffd8) return null
    for (let offset = 2; jpeg.readUInt8(offset) === 0xff;) {
      const marker = jpeg.readUInt8(offset + 1)
      const length = jpeg.readUInt16BE(offset + 2)
      if (
        marker === 0xe1 &&
        jpeg.toString('latin1', offset + 4, offset + 10) === 'Exif\0\0'
      ) {
        return parseTiff(jpeg.subarray(offset + 10, offset + 2 + length))
      }
      // Start of scan: the picture begins, no EXIF came before it
      if (marker === 0xda) return null
      offset += 2 + length
    }
    return null
  } catch (error) {
    // A read past the end of a cut or damaged file
    if (error instanceof RangeError) return null
    throw error
  }
}

const parseTiff = (tiff: Buffer): Exif => {
  const little = tiff.toString('latin1', 0, 2) === 'II'
  const u16 = (at: number) =>
    little ? tiff.readUInt16LE(at) : tiff.readUInt16BE(at)
  const u32 = (at: number) =>
    little ? tiff.readUInt32LE(at) : tiff.readUInt32BE(at)
  // tag -> [type, count, position of the 4-byte value or offset]
  const readIfd = (start: number) => {
    const tags = new Map<number, [number, number, number]>()
    for (let i = 0, count = u16(start); i < count; i++) {
      const entry = start + 2 + i * 12
      tags.set(u16(entry), [u16(entry + 2), u32(entry + 4), entry + 8])
    }
    return tags
  }
  const text = (tag?: [number, number, number]) => {
    if (!tag || tag[0] !== 2) return undefined
    const at = tag[1] > 4 ? u32(tag[2]) : tag[2]
    const value = tiff.toString('latin1', at, at + tag[1])
    return value.split('\0')[0].trim() || undefined
  }
  const integer = (tag?: [number, number, number]) => {
    if (tag?.[0] === 3) return u16(tag[2])
    if (tag?.[0] === 4) return u32(tag[2])
    return undefined
  }
  const rational = (
    tag?: [number, number, number]
  ): [number, number] | undefined => {
    if (!tag || tag[0] !== 5) return undefined
    const at = u32(tag[2])
    const pair: [number, number] = [u32(at), u32(at + 4)]
    return pair[0] > 0 && pair[1] > 0 ? pair : undefined
  }
  const ratio = (pair?: [number, number]) => pair && pair[0] / pair[1]

  const main = readIfd(u32(4))
  const exifAt = integer(main.get(0x8769))
  const exif = exifAt
    ? readIfd(exifAt)
    : new Map<number, [number, number, number]>()
  return {
    make: text(main.get(0x010f)),
    model: text(main.get(0x0110)),
    lens: text(exif.get(0xa434)),
    focal: ratio(rational(exif.get(0x920a))),
    focal35: integer(exif.get(0xa405)) || undefined,
    aperture: ratio(rational(exif.get(0x829d))),
    exposure: rational(exif.get(0x829a)),
    iso: integer(exif.get(0x8827)) || undefined,
    taken: text(exif.get(0x9003))
  }
}

// Makers write their company name; these are the names on the cameras.
// A camera not listed shows as "<make> <model>".
const CameraNames: Record<string, string> = {
  'OM Digital Solutions OM-3': 'OM System OM-3',
  'OLYMPUS CORPORATION E-M1MarkIII': 'Olympus E-M1 Mark III',
  'OLYMPUS IMAGING CORP. E-M5MarkII': 'Olympus E-M5 Mark II'
}

// Some iPhone photos carry no maker or model, only "iPhone 6 back camera ..."
const PhoneLens = /^(iP(?:hone|ad)\b.*?) (?:back|front) /

const round = (value: number) => Math.round(value * 10) / 10

/** What the viewer shows for a photo, from its EXIF fields. */
export const toInfo = (exif: Exif | null): MediaInfo => {
  if (!exif) return {}
  const { make, exposure } = exif
  const model = exif.model ?? exif.lens?.match(PhoneLens)?.[1]
  // shortcut: only Apple devices count as phones, add a maker when one is used
  const phone = make === 'Apple' || PhoneLens.test(exif.lens ?? '')
  // Canon writes its name in the model too: "Canon EOS 5D Mark III"
  const hasMake = phone || !make || model?.startsWith(`${make} `)
  const name = [hasMake ? undefined : make, model].filter(Boolean).join(' ')
  const taken = exif.taken?.match(/^(\d{4}):(\d\d):(\d\d) (\d\d:\d\d:\d\d)$/)
  const info: MediaInfo = {
    camera: CameraNames[name] ?? (name || undefined),
    // A phone's lens name repeats the phone's name
    lens: phone ? undefined : exif.lens,
    // A phone's real focal length is a few millimetres, so it gives the
    // 35 mm equivalent, which also tells its lenses apart
    focal:
      phone && exif.focal35
        ? exif.focal35
        : exif.focal && Math.round(exif.focal),
    aperture: exif.aperture && round(exif.aperture),
    // Cameras show 1/3 s and faster as a fraction and 0.4 s and slower in
    // seconds
    shutter:
      exposure &&
      (exposure[0] / exposure[1] >= 0.35
        ? String(round(exposure[0] / exposure[1]))
        : `1/${Math.round(exposure[1] / exposure[0])}`),
    iso: exif.iso,
    taken: taken ? `${taken[1]}-${taken[2]}-${taken[3]}T${taken[4]}` : undefined
  }
  return info
}

/** Why a model's alt text is not saved, or null when it is fine. */
export const checkAlt = (alt: unknown): string | null => {
  if (typeof alt !== 'string' || !alt.trim()) return 'empty'
  if (alt.length > MaxAltLength) return `over ${MaxAltLength} characters`
  if (/[\n\r<>]/.test(alt)) return 'line break or markup'
  if (!/[.!?]$/.test(alt.trim())) return 'no full stop'
  if (/^(an? )?(close-up )?(photo|image|picture|shot) of\b/i.test(alt.trim()))
    return 'starts by saying it is a photo'
  return null
}

const download = async (url: string, bytes?: number) => {
  for (let attempt = 0; ; attempt++) {
    // A dropped connection throws; it is retried like a bad status
    const response = await fetch(url, {
      headers: bytes ? { Range: `bytes=0-${bytes - 1}` } : {}
    }).catch((error: Error) => error)
    if (!(response instanceof Error) && response.ok)
      return Buffer.from(await response.arrayBuffer())
    if (attempt >= 3)
      throw new Error(
        `${response instanceof Error ? response.message : response.status} for ${url}`
      )
    await new Promise((resolve) => setTimeout(resolve, 2000 * 2 ** attempt))
  }
}

const inBatches = async <T>(
  items: T[],
  size: number,
  run: (batch: T[]) => Promise<unknown>
) => {
  for (let i = 0; i < items.length; i += size)
    await run(items.slice(i, i + size))
}

interface Loaded {
  title: string
  note: string
  token: string
  partition: number
  medias: Media[]
}

const loadAlbum = async (name: string): Promise<Loaded> => {
  if (Rides[name]) {
    const stream = await fetchStream(Rides[name])
    if (!stream) throw new Error(`Could not fetch ${name}`)
    return {
      title: name,
      note: `Photos from bicycle rides in ${name.replace('ride-', '')}.`,
      token: Rides[name],
      partition: stream.partition,
      medias: getMediaList(stream).sort((a, b) => a.createdAt - b.createdAt)
    }
  }
  const data = await getAlbum(name)
  // An empty answer is a failed fetch. A short one cannot be told apart from
  // a smaller album, which is why writeMeta never drops a saved photo.
  if (!data || data.medias.length === 0)
    throw new Error(`Could not fetch ${name}`)
  const { album } = data
  return {
    title: album.title,
    note:
      album.section === 'birds'
        ? `A bird album: every photo is of the species ${[album.title, album.scientificName].filter(Boolean).join(', ')}.`
        : album.description,
    token: album.token,
    partition: data.partition,
    medias: data.medias
  }
}

/** Fills in the signed URLs of iCloud medias; Google ones come with URLs. */
const fillUrls = async (album: Loaded, medias: Media[]) => {
  if (isGooglePhotosToken(album.token)) return
  const assets = isCloudKitAlbumToken(album.token)
    ? await fetchCloudKitAssets(album.token, getCloudKitRecordNames(medias))
    : await fetchAssetsUrl(
        album.partition,
        album.token,
        medias.map((media) => media.guid)
      ).then((response) => response?.json())
  if (!assets) throw new Error(`Could not fetch photo URLs for ${album.title}`)
  mergeMediaAssets(medias, assets)
}

// The grid shows the first derivative and the viewer the second
const getUrl = (album: Loaded, media: Media, size: 'small' | 'large') => {
  const [first, second] = Object.values(media.derivatives)
  if (isGooglePhotosToken(album.token)) {
    const base = first.url && googlePhotosBaseUrl(first.url)
    // =d is the file as uploaded, the only copy that keeps its EXIF
    return size === 'small' ? `${base}=d` : `${base}=w${TileSize}-h${TileSize}`
  }
  if (media.type === 'video')
    return media.derivatives[VideoPosterDerivative]?.url
  return (size === 'small' ? first : (second ?? first)).url
}

const readMeta = (name: string): Record<string, MediaInfo> =>
  fs.existsSync(getMediaInfoFile(name))
    ? JSON.parse(fs.readFileSync(getMediaInfoFile(name), 'utf8'))
    : {}

// One photo per line, in the album's order, so a rerun changes few lines.
// Photos the album no longer returns stay at the end: a fetch that came back
// short must not lose their alt text.
const writeMeta = (
  name: string,
  order: string[],
  meta: Record<string, MediaInfo>
) => {
  const known = new Set(order)
  const lines = [...order, ...Object.keys(meta).filter((id) => !known.has(id))]
    .filter((id) => meta[id])
    .map((id) => `  ${JSON.stringify(id)}: ${JSON.stringify(meta[id])}`)
  fs.mkdirSync(path.dirname(getMediaInfoFile(name)), { recursive: true })
  fs.writeFileSync(getMediaInfoFile(name), `{\n${lines.join(',\n')}\n}\n`)
}

const exif = async (name: string) => {
  const album = await loadAlbum(name)
  const meta = readMeta(name)
  const todo = album.medias.filter(
    (media) => media.type === 'photo' && !meta[media.guid]
  )
  await inBatches(todo, UrlBatch, async (batch) => {
    await fillUrls(album, batch)
    await inBatches(batch, Concurrency, (photos) =>
      Promise.all(
        photos.map(async (media) => {
          const url = getUrl(album, media, 'small')
          if (!url) throw new Error(`No URL for ${media.guid} in ${name}`)
          // Kept even when empty, so a photo with no EXIF is not read again
          meta[media.guid] = toInfo(readExif(await download(url, ExifBytes)))
        })
      )
    )
    writeMeta(
      name,
      album.medias.map((media) => media.guid),
      meta
    )
  })
  const cameras = new Map<string, number>()
  for (const media of album.medias) {
    const info = meta[media.guid]
    if (!info) continue
    const key = [info.camera ?? 'no camera data', info.lens]
      .filter(Boolean)
      .join(' + ')
    cameras.set(key, (cameras.get(key) ?? 0) + 1)
  }
  console.log(
    `${name}: ${todo.length} photos read. ${[...cameras].map(([key, count]) => `${key}: ${count}`).join(', ')}`
  )
}

const sheets = async (name: string) => {
  const album = await loadAlbum(name)
  const meta = readMeta(name)
  // `alt` makes the entry of a photo, and `exif` only reads photos with none
  const unread = album.medias.filter(
    (media) => media.type === 'photo' && !meta[media.guid]
  ).length
  if (unread)
    throw new Error(
      `${name}: ${unread} photos have no camera data yet, run exif first`
    )
  const dir = path.join(CacheDir, name)
  // Numbers start again, so alt files from an earlier run would be wrong
  fs.rmSync(dir, { recursive: true, force: true })
  fs.mkdirSync(dir, { recursive: true })
  const todo = album.medias.filter((media) => !meta[media.guid]?.alt)
  let sheet = 0
  await inBatches(todo, SheetPhotos, async (batch) => {
    await fillUrls(album, batch)
    const first = sheet * SheetPhotos + 1
    const tiles = await Promise.all(
      batch.map(async (media, index) => {
        const url = getUrl(album, media, 'large')
        if (!url) throw new Error(`No URL for ${media.guid} in ${name}`)
        const image = await sharp(await download(url))
          .rotate()
          .resize(TileSize - 8, TileSize - 8, {
            fit: 'contain',
            background: '#ffffff'
          })
          .extend({
            top: 4,
            bottom: 4,
            left: 4,
            right: 4,
            background: '#ffffff'
          })
          .png()
          .toBuffer()
        const label = Buffer.from(
          `<svg width="84" height="44"><rect width="84" height="44" rx="6" fill="black" opacity="0.75"/><text x="42" y="31" font-size="26" text-anchor="middle" fill="white" font-family="Helvetica">${first + index}</text></svg>`
        )
        const left = (index % Columns) * TileSize
        const top = Math.floor(index / Columns) * TileSize
        return [
          { input: image, left, top },
          { input: label, left: left + 8, top: top + 8 }
        ]
      })
    )
    sheet++
    await sharp({
      create: {
        width: Columns * TileSize,
        height: Math.ceil(batch.length / Columns) * TileSize,
        channels: 3,
        background: '#ffffff'
      }
    })
      .composite(tiles.flat())
      .jpeg({ quality: 85 })
      .toFile(path.join(dir, `sheet-${String(sheet).padStart(3, '0')}.jpg`))
  })
  fs.writeFileSync(
    path.join(dir, 'album.json'),
    JSON.stringify(
      {
        album: name,
        title: album.title,
        note: album.note,
        photos: todo.length,
        sheets: sheet,
        // Photo number N on the sheets is ids[N - 1]
        ids: todo.map((media) => media.guid),
        order: album.medias.map((media) => media.guid)
      },
      null,
      1
    )
  )
  console.log(`${name}: ${todo.length} photos on ${sheet} sheets`)
}

const alt = async (name: string) => {
  const dir = path.join(CacheDir, name)
  const { ids, order }: { ids: string[]; order: string[] } = JSON.parse(
    fs.readFileSync(path.join(dir, 'album.json'), 'utf8')
  )
  const meta = readMeta(name)
  const problems: string[] = []
  for (const file of fs.readdirSync(dir).sort()) {
    if (!/^alt-.*\.json$/.test(file)) continue
    const alts: Record<string, unknown> = JSON.parse(
      fs.readFileSync(path.join(dir, file), 'utf8')
    )
    for (const [number, text] of Object.entries(alts)) {
      const id = ids[Number(number) - 1]
      const problem = id ? checkAlt(text) : 'no such photo number'
      if (problem) problems.push(`${number} (${file}): ${problem}`)
      else meta[id] = { ...meta[id], alt: (text as string).trim() }
    }
  }
  writeMeta(name, order, meta)
  const missing = ids
    .map((id, index) => (meta[id]?.alt ? 0 : index + 1))
    .filter(Boolean)
  console.log(
    `${name}: ${ids.length - missing.length} of ${ids.length} have alt text` +
      (missing.length ? `, missing ${missing.join(' ')}` : '') +
      (problems.length ? `\n  refused: ${problems.join('; ')}` : '')
  )
  if (missing.length) process.exitCode = 1
}

const main = async () => {
  const [command, ...args] = process.argv.slice(2)
  const commands: Record<string, (name: string) => Promise<void>> = {
    exif,
    sheets,
    alt
  }
  const run = commands[command]
  if (!run || args.length === 0) {
    console.log('Usage: gallery-meta exif|sheets|alt <album...>|--all')
    process.exitCode = 1
    return
  }
  const names =
    args[0] === '--all'
      ? [...getAllAlbums().map((album) => album.name), ...Object.keys(Rides)]
      : args
  for (const name of names) await run(name)
}

if (process.argv[1]?.endsWith('gallery-meta.ts')) main()
