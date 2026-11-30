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
type Image = ReturnType<typeof sharp>
const ENCODERS = {
  webp: (image: Image) => image.webp({ quality: 82 }),
  avif: (image: Image) => image.avif({ quality: 50 })
}
const THUMBNAIL_SIZE = 64
// Largest mean difference, of 255, between the greyscale thumbnails of a JPEG
// and its copy. Copies of the same picture measure up to 1.3, a 3% change in
// brightness 2.5 and two different pictures 10 or more.
// shortcut: a smaller edit (a shift of a few pixels on a plain background)
// passes as unchanged; delete the two copies to have them written again, and
// hash the JPEGs into a manifest if that ever happens for real.
const MAX_DIFFERENCE = 2

// Decoded in full and without colour management: shrinking while decoding and
// converting the embedded profile give each format different pixels (up to 8
// of 255 for a copy that matches), which would hide a real difference.
const read = async (file: string) => {
  const { data, info } = await sharp(file, { ignoreIcc: true })
    .autoOrient()
    .greyscale()
    .raw()
    .toBuffer({ resolveWithObject: true })
  return {
    width: info.width,
    height: info.height,
    profile: (await sharp(file).metadata()).icc?.toString('base64'),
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
  const copy = await read(file)
  if (copy.width !== source.width || copy.height !== source.height) {
    return `is ${copy.width} x ${copy.height}, its JPEG is ${source.width} x ${source.height}`
  }
  if (copy.profile !== source.profile) {
    return 'does not have the colour profile of its JPEG'
  }
  let total = 0
  for (let i = 0; i < source.thumbnail.length; i++) {
    total += Math.abs(source.thumbnail[i] - copy.thumbnail[i])
  }
  const difference = total / source.thumbnail.length
  return difference > MAX_DIFFERENCE
    ? `shows a different picture from its JPEG (mean difference ${difference.toFixed(1)} of 255)`
    : null
}

const main = async () => {
  const check = process.argv.includes('--check')
  const jpegs = fs
    .readdirSync(GALLERY_DIR)
    .filter((name) => name.endsWith('.jpg') && !name.endsWith('.card.jpg'))
    .sort()
  const problems: string[] = []
  let written = 0
  for (const name of jpegs) {
    const jpeg = path.join(GALLERY_DIR, name)
    const source = await read(jpeg)
    for (const [extension, encode] of Object.entries(ENCODERS)) {
      const copy = jpeg.replace(/\.jpg$/, `.${extension}`)
      const problem = await findProblem(source, copy)
      if (!problem) continue
      if (check) {
        problems.push(`${path.basename(copy)} ${problem}`)
        continue
      }
      // The profile is kept and the pixels are not converted, as the readme
      // asks for the JPEG itself
      await encode(sharp(jpeg).autoOrient().keepIccProfile()).toFile(copy)
      const remaining = await findProblem(source, copy)
      if (remaining) {
        // Otherwise every run would write this copy again and the check
        // would never pass
        throw new Error(`${path.basename(copy)} ${remaining} after writing it`)
      }
      console.log(`gallery-copies: wrote ${path.basename(copy)} (${problem})`)
      written++
    }
  }

  if (problems.length > 0) {
    console.error(
      `check-gallery: ${problems.length} problem(s) found, run \`yarn optimize-images\` and commit the result`
    )
    for (const problem of problems) console.error(`  ${problem}`)
    process.exit(1)
  }
  console.log(
    check
      ? `check-gallery: the WebP and AVIF copies of ${jpegs.length} gallery covers match`
      : `gallery-copies: ${written} copies written, ${jpegs.length * 2 - written} already matched`
  )
}

main()
