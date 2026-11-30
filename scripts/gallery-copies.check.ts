// Self-check for the copy comparison, on pictures made here so it does not
// depend on what public/gallery holds: tsx scripts/gallery-copies.check.ts
// (runs before the real check in `yarn check-gallery`)
import assert from 'assert'
import fs from 'fs'
import os from 'os'
import path from 'path'
import sharp from 'sharp'

import { syncCopies } from './gallery-copies'

const SIZE = 256
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gallery-copies-'))
const jpeg = path.join(dir, 'cover.jpg')

// Coloured bands and gradients: enough detail for the encoders to lose some
const pixels = Buffer.alloc(SIZE * SIZE * 3)
for (let y = 0; y < SIZE; y++) {
  for (let x = 0; x < SIZE; x++) {
    const i = (y * SIZE + x) * 3
    pixels[i] = 128 + 60 * Math.sin(x / 9)
    pixels[i + 1] = 64 + y / 2
    pixels[i + 2] = 191 - x / 2
  }
}
const picture = () =>
  sharp(pixels, { raw: { width: SIZE, height: SIZE, channels: 3 } })

// Saves `image` as the cover, when given, and returns what the check reports
const problemsAfter = async (
  image: ReturnType<typeof sharp> | null,
  quality = 90
) => {
  if (image) await image.jpeg({ quality }).toFile(jpeg)
  return (await syncCopies(dir, true)).problems
}
const rewrite = async () => {
  await syncCopies(dir, false)
  assert.deepStrictEqual(await problemsAfter(null), [])
}

const main = async () => {
  // A share card gets no copies, so none is reported missing below
  await picture().jpeg().toFile(path.join(dir, 'cover.card.jpg'))
  assert.deepStrictEqual(await problemsAfter(picture()), [
    'cover.webp is missing',
    'cover.avif is missing'
  ])
  await rewrite()

  // The same picture saved again is not a new picture
  assert.deepStrictEqual(await problemsAfter(picture(), 60), [])

  // Colour alone: the brightness of every pixel stays about the same
  const recoloured = await problemsAfter(picture().modulate({ hue: 90 }))
  assert.strictEqual(recoloured.length, 2)
  assert.match(recoloured[0], /^cover\.webp shows a different picture/)
  assert.match(recoloured[1], /^cover\.avif shows a different picture/)
  await rewrite()

  const cropped = () =>
    picture().extract({ left: 0, top: 0, width: SIZE, height: 192 })
  assert.deepStrictEqual(await problemsAfter(cropped()), [
    'cover.webp is 256 x 256, its JPEG is 256 x 192',
    'cover.avif is 256 x 256, its JPEG is 256 x 192'
  ])
  await rewrite()

  assert.deepStrictEqual(await problemsAfter(cropped().withIccProfile('p3')), [
    'cover.webp does not have the colour profile of its JPEG',
    'cover.avif does not have the colour profile of its JPEG'
  ])
  await rewrite()

  // A copy cut short is reported, then written again
  for (const extension of ['webp', 'avif']) {
    const copy = path.join(dir, `cover.${extension}`)
    fs.writeFileSync(copy, fs.readFileSync(copy).subarray(0, 100))
  }
  const broken = await problemsAfter(null)
  assert.strictEqual(broken.length, 2)
  assert.match(broken[0], /^cover\.webp cannot be read/)
  assert.match(broken[1], /^cover\.avif cannot be read/)
  await rewrite()

  console.log('check-gallery: the comparison tells stale copies apart')
}

main().finally(() => fs.rmSync(dir, { recursive: true }))
