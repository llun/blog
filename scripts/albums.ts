// Fetches every album's photo list once (Google Photos or iCloud) and saves it
// in .cache/albums/<name>.json, ride galleries as ride-<country>.json. The
// export then reads only these files: an album page carries its first photos
// and /photos/<name>.json the whole list, and both come from the same fetch.
// With BLOG_OFFLINE every list is empty, as the pages were before.
import fs from 'fs'

import { COUNTRIES_DATA } from '../app/(header)/tags/ride/countries'
import { BLOG_OFFLINE } from '../libs/config'
import {
  fetchAlbumPhotos,
  fetchRidePhotos,
  getAllAlbums
} from '../libs/gallery'
import { PhotoList, PhotoListDir, photoListFile } from '../libs/photoLists'

// Albums fetched at the same time
const CONCURRENCY = 8

const main = async () => {
  const jobs: [string, () => Promise<PhotoList>][] = [
    ...getAllAlbums().map((album): [string, () => Promise<PhotoList>] => [
      album.name,
      () => fetchAlbumPhotos(album)
    ]),
    ...Object.entries(COUNTRIES_DATA).map(
      ([country, { galleryToken }]): [string, () => Promise<PhotoList>] => [
        `ride-${country}`,
        () => fetchRidePhotos(country, galleryToken)
      ]
    )
  ]

  // Start empty, so a run that stops halfway leaves no list from an earlier
  // run for the export to read: a missing list fails the build instead
  fs.rmSync(PhotoListDir, { recursive: true, force: true })
  fs.mkdirSync(PhotoListDir, { recursive: true })

  const empty: string[] = []
  let photos = 0
  let next = 0
  const worker = async () => {
    while (next < jobs.length) {
      const [name, fetchList] = jobs[next++]
      const list = await fetchList().catch((cause) => {
        throw new Error(`albums: cannot fetch ${name}`, { cause })
      })
      if (!list.medias.length) empty.push(name)
      photos += list.medias.length
      fs.writeFileSync(photoListFile(name), JSON.stringify(list))
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, worker))

  if (BLOG_OFFLINE) {
    console.log(`albums: BLOG_OFFLINE, ${jobs.length} empty photo lists saved`)
    return
  }
  console.log(
    `albums: ${jobs.length} photo lists saved, ${photos} photos` +
      (empty.length ? `; empty: ${empty.sort().join(', ')}` : '')
  )
}

main()
