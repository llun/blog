// Self-check for the copy comparison, on pictures made here so it does not
// depend on what public/gallery holds: tsx scripts/gallery-copies.check.ts
// (runs before the real check in `yarn check-gallery`)
import assert from 'assert'
import { spawnSync } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'
import sharp from 'sharp'

import { syncCopies } from './gallery-copies'

const SIZE = 256
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'gallery-copies-'))
const dir = path.join(root, 'public', 'gallery')
fs.mkdirSync(dir, { recursive: true })
const jpeg = path.join(dir, 'cover.jpg')
const webp = path.join(dir, 'cover.webp')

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
// The command as `yarn optimize-images` and `yarn check-gallery` run it
const command = (...args: string[]) =>
  spawnSync(
    process.execPath,
    [
      ...process.execArgv,
      path.join(import.meta.dirname, 'gallery-copies.ts'),
      ...args
    ],
    { cwd: root, encoding: 'utf8' }
  )

const main = async () => {
  // A share card gets no copies, so none is reported missing below. A cover
  // whose name only ends in "card" is not a share card and keeps its copies
  await picture().jpeg().toFile(path.join(dir, 'cover.card.jpg'))
  const postcard = path.join(dir, 'postcard.jpg')
  await picture().jpeg().toFile(postcard)
  assert.deepStrictEqual(await problemsAfter(picture()), [
    'cover.webp is missing',
    'cover.avif is missing',
    'postcard.webp is missing',
    'postcard.avif is missing'
  ])
  fs.rmSync(postcard)
  await rewrite()

  // The same picture saved again is not a new picture
  assert.deepStrictEqual(await problemsAfter(picture(), 60), [])

  // A change of colour alone, which a comparison of brightness would miss
  const recoloured = await problemsAfter(picture().modulate({ hue: 90 }))
  assert.strictEqual(recoloured.length, 2)
  assert.match(recoloured[0], /^cover\.webp shows a different picture/)
  assert.match(recoloured[1], /^cover\.avif shows a different picture/)

  // The command fails on that stale copy and --check leaves it as it was
  const stale = fs.readFileSync(webp)
  const failed = command('--check')
  assert.strictEqual(failed.status, 1)
  assert.match(failed.stderr, /cover\.webp shows a different picture/)
  assert.deepStrictEqual(fs.readFileSync(webp), stale)
  // Without --check it writes the copy again, then leaves it alone
  assert.strictEqual(command().status, 0)
  assert.strictEqual(command('--check').status, 0)
  const written = fs.statSync(webp).mtimeMs
  assert.match(command().stdout, /0 copies written, 2 already matched/)
  assert.strictEqual(fs.statSync(webp).mtimeMs, written)

  assert.strictEqual((await problemsAfter(picture())).length, 2)
  await rewrite()

  // A little brighter all over, too little to stand out in any one cell
  const brighter = await problemsAfter(picture().linear(1.06, 0))
  assert.strictEqual(brighter.length, 2)
  assert.match(brighter[0], /, (1?\d|2[0-4]) at most\)$/)
  await rewrite()

  const cropped = () =>
    picture().extract({ left: 0, top: 0, width: SIZE, height: 192 })
  assert.deepStrictEqual(await problemsAfter(cropped()), [
    'cover.webp is 256 x 256, its JPEG is 256 x 192',
    'cover.avif is 256 x 256, its JPEG is 256 x 192'
  ])
  await rewrite()

  // A touch-up in one place, too small to move the average past its limit.
  // One in the first corner and one in the last of a picture that is not
  // square: a comparison that skips part of the thumbnail misses one of them
  for (const [left, top] of [
    [0, 0],
    [SIZE - 16, 192 - 16]
  ]) {
    const retouched = await problemsAfter(
      cropped().composite([
        {
          input: {
            create: { width: 16, height: 16, channels: 3, background: '#000' }
          },
          left,
          top
        }
      ])
    )
    assert.strictEqual(retouched.length, 2)
    assert.match(retouched[0], /differs by [0-2]\.\d of 255 on average/)
  }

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

  // A CMYK JPEG is refused by name instead of failing on its profile
  await picture().toColourspace('cmyk').jpeg().toFile(jpeg)
  const cmyk = command('--check')
  assert.strictEqual(cmyk.status, 1)
  assert.match(cmyk.stderr, /^gallery-copies: cover\.jpg is a CMYK JPEG/)

  console.log('check-gallery: the comparison tells stale copies apart')
}

main().finally(() => fs.rmSync(root, { recursive: true }))
