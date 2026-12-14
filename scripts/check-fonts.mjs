#!/usr/bin/env node
// Fails the export when a page in out/ shows a Latin character that the
// uncut Noto Sans files drew but the cut files in app/fonts/ don't: it would
// show in a system font without a warning. The latin-ext file holds only
// Latin Extended-A, so a post with, say, ș or ơ trips it. To fix one, subset
// the missing range into the woff2 file and add it to that face's
// unicode-range in app/fonts/fonts.css.
//
// Coverage is read from the files themselves (their cmap), limited to each
// face's unicode-range, since a range can claim a character its file lacks.
//
// Usage: node scripts/check-fonts.mjs [outDir] [fontsCss]
import fs from 'node:fs'
import path from 'node:path'
import MarkdownIt from 'markdown-it'

import { withoutComments, withoutElements, withoutTags } from './html.mjs'
import { readCmap } from './woff2-cmap.mjs'

const outDir = path.resolve(process.argv[2] ?? 'out')
const fontsCss = path.resolve(process.argv[3] ?? 'app/fonts/fonts.css')

// The faces that draw the site's text: Noto Sans, then the looped Noto Sans
// Thai it falls through to. The code font and the logo face are other stacks.
const TEXT_FAMILIES = ['Noto Sans', 'Noto Sans Thai Looped']

// The characters the uncut Noto Sans latin and latin-ext files from Google
// Fonts drew: their cmaps within their unicode-ranges (fontTools, December
// 2026). Emoji, arrows and other scripts were never in them.
const UNCUT_NOTO_SANS =
  'U+0000, U+000D, U+0020-007E, U+00A0-02CC, U+02CE-02D7, U+02DA, ' +
  'U+02DC-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, ' +
  'U+1EF2-1EFF, U+2002, U+2009, U+200B, U+2013-2014, U+2018-201A, ' +
  'U+201C-201E, U+2020, U+2022, U+2026, U+2032-2033, U+2039-203A, U+2044, ' +
  'U+20A0-20C0, U+2113, U+2122, U+2212, U+2C60-2C7F, U+A720-A7CA, ' +
  'U+A7D0-A7D1, U+A7D3, U+A7D5-A7D9, U+A7F2-A7FF, U+FEFF, U+FFFD'

// Spaces, controls and invisible format characters draw nothing either way
const INVISIBLE = /[\p{Z}\p{Cc}\p{Cf}]/u

const parseRanges = (value) =>
  value
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const match = /^U\+([0-9A-F?]+)(?:-([0-9A-F]+))?$/i.exec(part)
      if (!match) throw new Error(`check-fonts: cannot read range ${part}`)
      const [, start, end] = match
      return [
        parseInt(start.replace(/\?/g, '0'), 16),
        parseInt(end ?? start.replace(/\?/g, 'F'), 16)
      ]
    })

const inRanges = (ranges, codePoint) =>
  ranges.some(([start, end]) => codePoint >= start && codePoint <= end)

// What the text faces in fonts.css draw: each file's cmap within its range
const textCoverage = (css) => {
  const covered = new Set()
  let faces = 0
  for (const [, block] of css.matchAll(/@font-face\s*{([^}]*)}/g)) {
    const family = /font-family:\s*['"]([^'"]+)['"]/.exec(block)?.[1]
    if (!TEXT_FAMILIES.includes(family)) continue
    const file = /url\(\s*['"]?([^'")]+)['"]?\s*\)/.exec(block)?.[1]
    const range = /unicode-range:\s*([^;]+);/.exec(block)?.[1]
    if (!file || !range) {
      throw new Error(`check-fonts: a ${family} face has no url() or range`)
    }
    const ranges = parseRanges(range)
    for (const codePoint of readCmap(path.resolve(path.dirname(fontsCss), file))) {
      if (inRanges(ranges, codePoint)) covered.add(codePoint)
    }
    faces++
  }
  if (!faces) throw new Error(`check-fonts: no text faces in ${fontsCss}`)
  return covered
}

if (!fs.existsSync(outDir)) {
  console.error(`check-fonts: ${outDir} does not exist, run the export first`)
  process.exit(1)
}

const covered = textCoverage(fs.readFileSync(fontsCss, 'utf8'))
const expected = parseRanges(UNCUT_NOTO_SANS)
// Character references, named ones included (&dagger;, &scaron;)
const { unescapeAll } = new MarkdownIt().utils

const walk = (dir) =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) return walk(full)
    return entry.name.endsWith('.html') ? [full] : []
  })

// Only what the page shows: no scripts, styles, comments or tags
const shownText = (html) =>
  unescapeAll(
    withoutTags(withoutComments(withoutElements(html, ['script', 'style'])))
  )

const missing = new Map()
let latin = 0
for (const file of walk(outDir)) {
  const page = `/${path.relative(outDir, file).split(path.sep).join('/')}`
  for (const character of new Set(shownText(fs.readFileSync(file, 'utf8')))) {
    const codePoint = character.codePointAt(0)
    if (INVISIBLE.test(character) || !inRanges(expected, codePoint)) continue
    latin++
    if (covered.has(codePoint)) continue
    if (!missing.has(codePoint)) missing.set(codePoint, [])
    missing.get(codePoint).push(page)
  }
}

// A site without a single Latin letter means the text reading broke
if (!latin) {
  console.error(`check-fonts: no Latin text found in ${outDir}`)
  process.exit(1)
}
if (missing.size) {
  console.error(
    `check-fonts: ${missing.size} character(s) the fonts in ${path.relative(process.cwd(), fontsCss)} don't draw`
  )
  for (const [codePoint, pages] of [...missing].sort(([a], [b]) => a - b)) {
    const code = codePoint.toString(16).toUpperCase().padStart(4, '0')
    const more = pages.length > 1 ? ` and ${pages.length - 1} more` : ''
    console.error(
      `  U+${code} ${String.fromCodePoint(codePoint)} on ${pages[0]}${more}`
    )
  }
  process.exit(1)
}
console.log('check-fonts: the self-hosted fonts draw every Latin character on the site')
