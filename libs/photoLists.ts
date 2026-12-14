import fs from 'fs'
import path from 'path'

import { Media } from './apple/media'

/** An album's photos, as its page and its JSON file carry them. */
export interface PhotoList {
  partition: number
  medias: Media[]
}

/**
 * Where an album's whole photo list is served (app/photos/[file]/route.ts).
 * Ride galleries use the name `ride-<country>`.
 */
export const photoListUrl = (name: string) => `/photos/${name}.json`

// `yarn albums` fetches every album once and saves its list here. The export
// reads only these files, so an album page and its JSON file always hold the
// same list, however many build workers read it.
export const PhotoListDir = path.join(process.cwd(), '.cache', 'albums')

export const photoListFile = (name: string) =>
  path.join(PhotoListDir, `${name}.json`)

export const readPhotoList = (name: string): PhotoList => {
  const file = photoListFile(name)
  if (!fs.existsSync(file)) {
    throw new Error(`${file} is missing: run yarn albums before the export`)
  }
  return JSON.parse(fs.readFileSync(file, 'utf8'))
}
