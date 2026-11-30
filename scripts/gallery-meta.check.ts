// Self-check for the EXIF reader and the alt text rules: yarn tsx scripts/gallery-meta.check.ts
import assert from 'assert'
import sharp from 'sharp'

import { checkAlt, readExif, toInfo } from './gallery-meta'

const jpeg = (ifd0: Record<string, string>, exif: Record<string, string>) =>
  sharp({
    create: { width: 8, height: 8, channels: 3, background: '#808080' }
  })
    .jpeg()
    .withExif({ IFD0: ifd0, IFD2: exif })
    .toBuffer()

const main = async () => {
  const camera = await jpeg(
    { Make: 'OM Digital Solutions   ', Model: 'OM-3            ' },
    {
      ExposureTime: '1/640',
      FNumber: '63/10',
      ISOSpeedRatings: '2000',
      DateTimeOriginal: '2025:04:18 18:16:29',
      FocalLength: '400/1',
      LensModel: 'LEICA DG 100-400/F4.0-6.3'
    }
  )
  assert.deepStrictEqual(toInfo(readExif(camera)), {
    camera: 'OM System OM-3',
    lens: 'LEICA DG 100-400/F4.0-6.3',
    focal: 400,
    aperture: 6.3,
    shutter: '1/640',
    iso: 2000,
    taken: '2025-04-18T18:16:29'
  })
  // Cut short like a ranged download: the EXIF block is still all there
  assert.strictEqual(readExif(camera.subarray(0, 600))?.model, 'OM-3')
  // Cut inside the EXIF block: no data, no crash
  assert.deepStrictEqual(toInfo(readExif(camera.subarray(0, 40))), {})

  // A phone: no lens name, the 35 mm equivalent focal length, slow shutter
  const phone = await jpeg(
    { Make: 'Apple', Model: 'iPhone 15 Pro' },
    {
      ExposureTime: '10/13',
      FNumber: '1244236/699009',
      FocalLength: '251773/37217',
      FocalLengthIn35mmFilm: '24',
      LensModel: 'iPhone 15 Pro back triple camera 6.765mm f/1.78'
    }
  )
  assert.deepStrictEqual(toInfo(readExif(phone)), {
    camera: 'iPhone 15 Pro',
    focal: 24,
    aperture: 1.8,
    shutter: '0.8'
  })

  // No EXIF at all, and not a JPEG
  const plain = await sharp({
    create: { width: 8, height: 8, channels: 3, background: '#808080' }
  })
    .jpeg()
    .toBuffer()
  assert.deepStrictEqual(toInfo(readExif(plain)), {})
  assert.strictEqual(readExif(Buffer.from('not a jpeg')), null)

  assert.strictEqual(checkAlt('European robin preening on a branch.'), null)
  assert.ok(checkAlt(''))
  assert.ok(checkAlt(7))
  assert.ok(checkAlt('A photo of a robin.'))
  assert.ok(checkAlt('Image of a robin.'))
  assert.ok(checkAlt('Robin\non a branch'))
  assert.ok(checkAlt('x'.repeat(121)))
  console.log('ok')
}

main()
