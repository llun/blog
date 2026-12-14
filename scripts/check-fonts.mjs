#!/usr/bin/env node
// Fails the export when a page in out/ shows a Latin character that the
// self-hosted Noto Sans files don't cover. The files in app/fonts/ are cut to
// what the site uses (the latin-ext file holds only Latin Extended-A), so a
// post with, say, ș or ơ would otherwise show that letter in a system font
// without a warning. To fix one, subset the missing range into the woff2 file
// and add it to that file's unicode-range in app/fonts/fonts.css.
//
// Usage: node scripts/check-fonts.mjs [outDir] [fontsCss]
import fs from 'node:fs'
import path from 'node:path'

const outDir = path.resolve(process.argv[2] ?? 'out')
const fontsCss = path.resolve(process.argv[3] ?? 'app/fonts/fonts.css')

// What Noto Sans can draw in Latin script: the ranges of Google Fonts' latin
// and latin-ext subsets. Emoji, arrows and other scripts were never in these
// files and fall back to system fonts as before.
const NOTO_SANS_LATIN =
  'U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, ' +
  'U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, ' +
  'U+2212, U+2215, U+FEFF, U+FFFD, U+0100-02BA, U+02BD-02C5, U+02C7-02CC, ' +
  'U+02CE-02D7, U+02DD-02FF, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, ' +
  'U+20A0-20AB, U+20AD-20C4, U+2113, U+2C60-2C7F, U+A720-A7FF'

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

if (!fs.existsSync(outDir)) {
  console.error(`check-fonts: ${outDir} does not exist, run the export first`)
  process.exit(1)
}

const declared = [
  ...fs
    .readFileSync(fontsCss, 'utf8')
    .matchAll(/unicode-range:\s*([^;]+);/g)
].flatMap(([, value]) => parseRanges(value))
const latin = parseRanges(NOTO_SANS_LATIN)

const walk = (dir) =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) return walk(full)
    return entry.name.endsWith('.html') ? [full] : []
  })

// Drops the elements whose text is not shown (scripts, styles, comments),
// then the tags. The input is our own exported HTML, not untrusted markup.
const shownText = (html) =>
  html
    .replace(/<script\b[\s\S]*?<\/script\s*>/gi, ' ')
    .replace(/<style\b[\s\S]*?<\/style\s*>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) =>
      String.fromCodePoint(parseInt(hex, 16))
    )
    .replace(/&#([0-9]+);/g, (_, decimal) =>
      String.fromCodePoint(parseInt(decimal, 10))
    )

const missing = new Map()
for (const file of walk(outDir)) {
  const page = `/${path.relative(outDir, file).split(path.sep).join('/')}`
  for (const character of new Set(shownText(fs.readFileSync(file, 'utf8')))) {
    const codePoint = character.codePointAt(0)
    if (!inRanges(latin, codePoint) || inRanges(declared, codePoint)) continue
    if (!missing.has(codePoint)) missing.set(codePoint, [])
    missing.get(codePoint).push(page)
  }
}

if (missing.size) {
  console.error(
    `check-fonts: ${missing.size} character(s) the font files in ${path.relative(process.cwd(), fontsCss)} don't cover`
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
console.log('check-fonts: every Latin character on the site has its font')
