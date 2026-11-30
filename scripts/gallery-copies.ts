// Writes the WebP and AVIF copy of every cover in public/gallery. The album
// lists (components/AlbumList.tsx) serve those copies before the JPEG, so a
// cover whose JPEG was replaced keeps showing the old picture until its copies
// are written again. Only copies that are missing or no longer match their
// JPEG are written, so adding one cover leaves the other files alone.
//
// The share cards (*.card.jpg) get no copies: og:image takes the JPEG and no
// page serves another format.
//
// With --check nothing is written and a missing or stale copy fails the run
// (`yarn check-gallery`, the last step of `yarn export`).
import fs from 'fs'
import path from 'path'
import sharp from 'sharp'

const GALLERY_DIR = path.join(process.cwd(), 'public', 'gallery')
// A copy is read, written again and read once more in one run; with the
// cache on, the last read returns the old picture
sharp.cache(false)
type Image = ReturnType<typeof sharp>
const ENCODERS = {
  webp: (image: Image) => image.webp({ quality: 82 }),
  avif: (image: Image) => image.avif({ quality: 50 })
}
const THUMBNAIL_SIZE = 64
// A copy shows another picture when its colour thumbnail differs from the
// JPEG's by more than 3 of 255 on average (a change all over: another picture,
// a new tint) or by more than 24 in one cell (a change in one place: a
// touch-up, a shift of a few pixels). The copies in public/gallery differ from
// their JPEGs by at most 1.5 on average and 12 in a cell. That holds at the
// sizes the readme sets (512 x 512 and 1200 x 630), where a cell averages
// many pixels: a matching copy of a picture under about 100 pixels wide can
// exceed both limits.
// shortcut: a faint change all over (a couple of percent brighter) stays
// under both limits and passes as unchanged; delete the two copies to have
// them written again, and hash the JPEGs into a manifest if that ever happens
// for real.
const MAX_MEAN_DIFFERENCE = 3
const MAX_CELL_DIFFERENCE = 24

// Decoded in full and without colour management: shrinking while decoding and
// converting the embedded profile give each format different pixels (up to 8
// of 255 for a copy that matches), which would hide a real difference.
const read = async (file: string) => {
  const { data, info } = await sharp(file, { ignoreIcc: true })
    .autoOrient()
    // Three channels whatever the file holds, so the thumbnails line up
    .removeAlpha()
    .toColourspace('srgb')
    .raw()
    .toBuffer({ resolveWithObject: true })
  const { icc, space } = await sharp(file).metadata()
  return {
    width: info.width,
    height: info.height,
    space,
    profile: icc?.toString('base64'),
    thumbnail: await sharp(data, { raw: info })
      .resize(THUMBNAIL_SIZE, THUMBNAIL_SIZE, { fit: 'fill' })
      .raw()
      .toBuffer()
  }
}

// What is wrong with a copy of `source`, or null when it matches
const findProblem = async (
  source: Awaited<ReturnType<typeof read>>,
  file: string
) => {
  if (!fs.existsSync(file)) return 'is missing'
  let copy: typeof source
  try {
    copy = await read(file)
  } catch (error) {
    // A copy cut short by an interrupted write is written again like any other
    return `cannot be read (${(error as Error).message})`
  }
  if (copy.width !== source.width || copy.height !== source.height) {
    return `is ${copy.width} x ${copy.height}, its JPEG is ${source.width} x ${source.height}`
  }
  if (copy.profile !== source.profile) {
    return 'does not have the colour profile of its JPEG'
  }
  let total = 0
  let largest = 0
  for (let i = 0; i < source.thumbnail.length; i++) {
    const difference = Math.abs(source.thumbnail[i] - copy.thumbnail[i])
    total += difference
    largest = Math.max(largest, difference)
  }
  const mean = total / source.thumbnail.length
  return mean > MAX_MEAN_DIFFERENCE || largest > MAX_CELL_DIFFERENCE
    ? `shows a different picture from its JPEG (differs by ${mean.toFixed(1)} of 255 on average, ${largest} at most)`
    : null
}

// Lists the copies in `dir` that are missing or do not match their JPEG, and
// writes them again unless `check` is set
export const syncCopies = async (dir: string, check: boolean) => {
  const jpegs = fs
    .readdirSync(dir)
    .filter((name) => name.endsWith('.jpg') && !name.endsWith('.card.jpg'))
    .sort()
  const problems: string[] = []
  for (const name of jpegs) {
    const jpeg = path.join(dir, name)
    const source = await read(jpeg).catch((error: Error) => {
      throw new Error(`${name} cannot be read (${error.message})`)
    })
    if (source.space === 'cmyk') {
      // sharp writes the copies as sRGB, so no copy could keep its profile
      throw new Error(
        `${name} is a CMYK JPEG: save it as RGB, which browsers and its copies need`
      )
    }
    for (const [extension, encode] of Object.entries(ENCODERS)) {
      const copy = jpeg.replace(/\.jpg$/, `.${extension}`)
      const problem = await findProblem(source, copy)
      if (!problem) continue
      problems.push(`${path.basename(copy)} ${problem}`)
      if (check) continue
      // The profile is kept and the pixels are not converted, as the readme
      // asks for the JPEG itself
      await encode(sharp(jpeg).autoOrient().keepIccProfile()).toFile(copy)
      const remaining = await findProblem(source, copy)
      if (remaining) {
        // Otherwise every run would write this copy again and the check
        // would never pass
        throw new Error(`${path.basename(copy)} ${remaining} after writing it`)
      }
    }
  }
  return { images: jpegs.length, problems }
}

const main = async () => {
  const check = process.argv.includes('--check')
  const { images, problems } = await syncCopies(GALLERY_DIR, check)
  if (!check) {
    for (const problem of problems) console.log(`gallery-copies: ${problem}`)
    console.log(
      `gallery-copies: ${problems.length} copies written, ${images * 2 - problems.length} already matched`
    )
  } else if (problems.length > 0) {
    console.error(
      `check-gallery: ${problems.length} problem(s) found, run \`yarn optimize-images\` and commit the result`
    )
    for (const problem of problems) console.error(`  ${problem}`)
    process.exitCode = 1
  } else {
    console.log(
      `check-gallery: the WebP and AVIF copies of ${images} gallery covers match`
    )
  }
}

if (process.argv[1]?.endsWith('gallery-copies.ts')) {
  main().catch((error: Error) => {
    console.error(`gallery-copies: ${error.message}`)
    process.exitCode = 1
  })
}
