import fs from 'fs'
import memoize from 'lodash/memoize.js'
import path from 'path'

import { Media, getMediaList } from './apple/media'
import { fetchStream } from './apple/webstream'
import {
  NETHERLANDS_ALBUM_TOKEN,
  SINGAPORE_ALBUM_TOKEN,
  SLOVENIA_ALBUM_TOKEN
} from './config'
import { withMediaInfo } from './gallery'

export const RIDE_GALLERY_TOKENS: Record<string, string> = {
  netherlands: NETHERLANDS_ALBUM_TOKEN,
  singapore: SINGAPORE_ALBUM_TOKEN,
  slovenia: SLOVENIA_ALBUM_TOKEN
}

/** A country's ride photos, newest first, with their saved camera data. */
export const getRideMedias = memoize(
  async (country: string): Promise<{ medias: Media[]; partition: number }> => {
    // MEASUREMENT ONLY (not for merge): real album data dumped on the Mac
    const fixtures = process.env.BLOG_FIXTURES
    const fixture = fixtures && path.join(fixtures, `ride-${country}.json`)
    if (fixture && fs.existsSync(fixture)) {
      return JSON.parse(fs.readFileSync(fixture, 'utf8'))
    }
    const stream = await fetchStream(RIDE_GALLERY_TOKENS[country])
    const medias = withMediaInfo(
      `ride-${country}`,
      stream
        ? getMediaList(stream).sort(
            (first, second) => second.createdAt - first.createdAt
          )
        : []
    )
    return { medias, partition: stream?.partition ?? 0 }
  }
)
