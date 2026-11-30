// Self-check for the EXIF reader and the alt text rules: yarn tsx scripts/gallery-meta.check.ts
import assert from 'assert'
import sharp from 'sharp'

import { MediaInfo } from '../libs/apple/media'
import { checkAlt, readExif, toInfo } from './gallery-meta'

// As the JSON file holds it: fields with no value are left out
const saved = (info: MediaInfo) => JSON.parse(JSON.stringify(info))

const jpeg = (
  ifd0: Record<string, string>,
  exif: Record<string, string>,
  gps: Record<string, string> = {}
) =>
  sharp({
    create: { width: 8, height: 8, channels: 3, background: '#808080' }
  })
    .jpeg()
    .withExif({ IFD0: ifd0, IFD2: exif, IFD3: gps })
    .toBuffer()

// A hand-built big-endian EXIF block, the byte order iPhones write (sharp
// writes little-endian): maker, model, f-number and 35 mm focal length
const bigEndian = (fNumber: [number, number]) => {
  const tiff = Buffer.alloc(140)
  let ifd = 8
  const entry = (
    index: number,
    tag: number,
    type: number,
    count: number,
    value: number
  ) => {
    const at = ifd + 2 + index * 12
    tiff.writeUInt16BE(tag, at)
    tiff.writeUInt16BE(type, at + 2)
    tiff.writeUInt32BE(count, at + 4)
    if (type === 3) tiff.writeUInt16BE(value, at + 8)
    else tiff.writeUInt32BE(value, at + 8)
  }
  tiff.write('MM', 0, 'latin1')
  tiff.writeUInt16BE(42, 2)
  tiff.writeUInt32BE(ifd, 4)
  tiff.writeUInt16BE(3, ifd)
  entry(0, 0x010f, 2, 6, 100)
  tiff.write('Apple\0', 100, 'latin1')
  entry(1, 0x0110, 2, 14, 110)
  tiff.write('iPhone 15 Pro\0', 110, 'latin1')
  entry(2, 0x8769, 4, 1, 60)
  ifd = 60
  tiff.writeUInt16BE(2, ifd)
  entry(0, 0x829d, 5, 1, 130)
  tiff.writeUInt32BE(fNumber[0], 130)
  tiff.writeUInt32BE(fNumber[1], 134)
  entry(1, 0xa405, 3, 1, 77)
  const block = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiff])
  const header = Buffer.from([0xff, 0xd8, 0xff, 0xe1, 0, 0])
  header.writeUInt16BE(block.length + 2, 4)
  return Buffer.concat([header, block, Buffer.from([0xff, 0xda])])
}

const main = async () => {
  // The file also says where it was taken: nothing of that comes out
  const camera = await jpeg(
    { Make: 'OM Digital Solutions   ', Model: 'OM-3            ' },
    {
      ExposureTime: '1/640',
      FNumber: '63/10',
      ISOSpeedRatings: '2000',
      DateTimeOriginal: '2025:04:18 18:16:29',
      FocalLength: '400/1',
      LensModel: 'LEICA DG 100-400/F4.0-6.3'
    },
    { GPSLatitudeRef: 'N', GPSLatitude: '52/1 0/1 36/1' }
  )
  assert.deepStrictEqual(saved(toInfo(readExif(camera))), {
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
  assert.deepStrictEqual(saved(toInfo(readExif(camera.subarray(0, 40)))), {})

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
  assert.deepStrictEqual(saved(toInfo(readExif(phone))), {
    camera: 'iPhone 15 Pro',
    focal: 24,
    aperture: 1.8,
    shutter: '0.8'
  })
  // Big-endian, and a phone by its maker alone
  assert.deepStrictEqual(saved(toInfo(readExif(bigEndian([14, 5])))), {
    camera: 'iPhone 15 Pro',
    focal: 77,
    aperture: 2.8
  })
  // A zero on either side of a fraction is no value
  assert.strictEqual(toInfo(readExif(bigEndian([14, 0]))).aperture, undefined)
  assert.strictEqual(toInfo(readExif(bigEndian([0, 5]))).aperture, undefined)

  // The maker's name is not doubled, and a phone with no maker or model is
  // still a phone
  assert.strictEqual(
    toInfo({ make: 'Canon', model: 'Canon EOS 5D Mark III' }).camera,
    'Canon EOS 5D Mark III'
  )
  assert.deepStrictEqual(
    saved(toInfo({ lens: 'iPhone 6 back camera 4.15mm f/2.2', focal35: 29 })),
    { camera: 'iPhone 6', focal: 29 }
  )
  assert.strictEqual(
    toInfo({ make: 'OLYMPUS CORPORATION', model: 'E-M1MarkIII' }).camera,
    'Olympus E-M1 Mark III'
  )
  assert.strictEqual(
    toInfo({ make: 'OLYMPUS IMAGING CORP.', model: 'E-M5MarkII' }).camera,
    'Olympus E-M5 Mark II'
  )
  assert.strictEqual(toInfo({ make: 'X', model: 'Y', focal: 12.4 }).focal, 12)
  assert.strictEqual(toInfo({ exposure: [1, 3] }).shutter, '1/3')
  assert.strictEqual(toInfo({ exposure: [2, 5] }).shutter, '0.4')
  assert.strictEqual(toInfo({ exposure: [13, 1] }).shutter, '13')
  // A camera with no clock set writes blanks
  assert.strictEqual(toInfo({ taken: '    :  :     :  :  ' }).taken, undefined)

  // No EXIF at all, and not a JPEG
  const plain = await sharp({
    create: { width: 8, height: 8, channels: 3, background: '#808080' }
  })
    .jpeg()
    .toBuffer()
  assert.deepStrictEqual(saved(toInfo(readExif(plain))), {})
  assert.strictEqual(readExif(Buffer.from('not a jpeg')), null)

  assert.strictEqual(checkAlt('European robin preening on a branch.'), null)
  assert.strictEqual(checkAlt('Picture frames on a white wall.'), null)
  assert.strictEqual(checkAlt(`${'x'.repeat(119)}.`), null)
  assert.ok(checkAlt(`${'x'.repeat(120)}.`))
  assert.ok(checkAlt(''))
  assert.ok(checkAlt(7))
  assert.ok(checkAlt('A photo of a robin.'))
  assert.ok(checkAlt('Image of a robin.'))
  assert.ok(checkAlt('Picture of a robin.'))
  assert.ok(checkAlt('Close-up photo of a robin.'))
  assert.ok(checkAlt('Shot of a robin.'))
  assert.ok(checkAlt('Robin\non a branch.'))
  assert.ok(checkAlt('Robin on a <b>branch</b>.'))
  assert.ok(checkAlt('Robin on a branch'))
  console.log('ok')
}

main()
