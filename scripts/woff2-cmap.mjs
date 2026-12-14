// The characters a .woff2 font file can draw, read from its cmap table without
// a font library. A WOFF2 file is a table directory and one Brotli stream with
// the tables back to back (https://www.w3.org/TR/WOFF2/).
import fs from 'node:fs'
import zlib from 'node:zlib'

const HEADER_SIZE = 48
// Index 0 of the spec's known-tag table is cmap; glyf and loca are 10 and 11
const CMAP = 0
const GLYF = 10
const LOCA = 11
const ARBITRARY_TAG = 63

export const readCmap = (file) => {
  const data = fs.readFileSync(file)
  if (data.toString('latin1', 0, 4) !== 'wOF2') {
    throw new Error(`${file} is not a WOFF2 font`)
  }
  if (data.toString('latin1', 4, 8) === 'ttcf') {
    throw new Error(`${file} is a font collection`)
  }
  const numTables = data.readUInt16BE(12)
  const compressedSize = data.readUInt32BE(20)

  let position = HEADER_SIZE
  const readBase128 = () => {
    let value = 0
    for (let i = 0; i < 5; i++) {
      const byte = data[position++]
      value = value * 128 + (byte & 0x7f)
      if (!(byte & 0x80)) return value
    }
    throw new Error(`${file}: bad UIntBase128`)
  }

  // Each table's length in the stream: its transformed length when it has one
  let offset = 0
  let cmap = null
  for (let i = 0; i < numTables; i++) {
    const flags = data[position++]
    const tag = flags & 0x3f
    if (tag === ARBITRARY_TAG) position += 4
    const version = flags >> 6
    const length = readBase128()
    const transformed =
      tag === GLYF || tag === LOCA ? version !== 3 : version !== 0
    const streamLength = transformed ? readBase128() : length
    if (tag === CMAP) cmap = { offset, length }
    offset += streamLength
  }
  if (!cmap) throw new Error(`${file} has no cmap table`)

  const tables = zlib.brotliDecompressSync(
    data.subarray(position, position + compressedSize)
  )
  const table = tables.subarray(cmap.offset, cmap.offset + cmap.length)
  const codePoints = new Set()

  // The subtable a browser uses: full Unicode (format 12) before BMP-only
  // (format 4), as HarfBuzz picks them
  const PREFERENCE = [
    [3, 10],
    [0, 6],
    [0, 4],
    [3, 1],
    [0, 3],
    [0, 2],
    [0, 1],
    [0, 0]
  ]
  const numSubtables = table.readUInt16BE(2)
  const subtables = new Map()
  for (let i = 0; i < numSubtables; i++) {
    const key = `${table.readUInt16BE(4 + i * 8)}/${table.readUInt16BE(6 + i * 8)}`
    if (!subtables.has(key)) subtables.set(key, table.readUInt32BE(8 + i * 8))
  }
  const start = PREFERENCE.map(([platform, encoding]) =>
    subtables.get(`${platform}/${encoding}`)
  ).find((offset) => offset !== undefined)
  if (start === undefined) throw new Error(`${file} has no Unicode cmap`)

  const format = table.readUInt16BE(start)
  if (format === 4) {
    const segments = table.readUInt16BE(start + 6) / 2
    const ends = start + 14
    const starts = ends + segments * 2 + 2
    const deltas = starts + segments * 2
    const rangeOffsets = deltas + segments * 2
    for (let s = 0; s < segments; s++) {
      const first = table.readUInt16BE(starts + s * 2)
      const last = table.readUInt16BE(ends + s * 2)
      const delta = table.readInt16BE(deltas + s * 2)
      const rangeOffset = table.readUInt16BE(rangeOffsets + s * 2)
      for (let code = first; code <= last && code !== 0xffff; code++) {
        let glyph
        if (rangeOffset === 0) {
          glyph = (code + delta) & 0xffff
        } else {
          const at = rangeOffsets + s * 2 + rangeOffset + (code - first) * 2
          const index = table.readUInt16BE(at)
          glyph = index === 0 ? 0 : (index + delta) & 0xffff
        }
        if (glyph !== 0) codePoints.add(code)
      }
    }
  } else if (format === 12) {
    const groups = table.readUInt32BE(start + 12)
    for (let g = 0; g < groups; g++) {
      const at = start + 16 + g * 12
      const first = table.readUInt32BE(at)
      const last = table.readUInt32BE(at + 4)
      const glyph = table.readUInt32BE(at + 8)
      for (let code = first; code <= last; code++) {
        if (glyph + (code - first) !== 0) codePoints.add(code)
      }
    }
  } else {
    throw new Error(`${file}: cmap format ${format} is not read here`)
  }
  return codePoints
}
