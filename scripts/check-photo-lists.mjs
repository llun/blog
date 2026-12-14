#!/usr/bin/env node
// Album pages carry their first photos and say how many the album has
// (data-photos on the grid); the rest come from the JSON list the grid names
// (data-photo-list). Fails the export when:
// - a list is missing, unreadable, or holds a different number of photos than
//   its page says, or an entry has no guid or derivatives;
// - a page's tiles are not the list's first photos, in order (read from each
//   tile's label, which names the photo's description or its number);
// - a list with photos is named by no page, or by more than one: a page that
//   lost its photos renders no grid at all.
//
// Usage: node scripts/check-photo-lists.mjs [outDir]
import fs from 'node:fs'
import path from 'node:path'

import { InitialMedias } from '../components/mediaBatches.ts'

const outDir = path.resolve(process.argv[2] ?? 'out')
const ListDir = 'photos'
// With BLOG_OFFLINE every album is empty, so no page has a grid
const offline = ['1', 'true', 'yes'].includes(
  (process.env.BLOG_OFFLINE ?? '').toLowerCase()
)

const walk = (dir) =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name)
    return entry.isDirectory() ? walk(full) : [full]
  })

// React escapes these in attribute values
const ENTITIES = {
  '&amp;': '&',
  '&quot;': '"',
  '&#x27;': "'",
  '&lt;': '<',
  '&gt;': '>'
}
const attribute = (tag, name) => {
  const value = new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1]
  return value?.replace(
    /&(amp|quot|#x27|lt|gt);/g,
    (entity) => ENTITIES[entity]
  )
}

// The label Medias gives a tile (getLabel and getDescription): the owner's
// caption, else the saved alt text, else the photo's number
const tileLabel = (media, index) => {
  const caption = typeof media.caption === 'string' ? media.caption.trim() : ''
  const description = caption || media.info?.alt
  if (description) return `Open ${description}`
  return `Open ${media.type === 'video' ? 'video' : 'photo'} ${index + 1}`
}

const readList = (listUrl) => {
  const file = path.join(outDir, listUrl)
  if (!listUrl.startsWith(`/${ListDir}/`) || !fs.existsSync(file)) {
    return { problem: `its photo list ${listUrl} is missing` }
  }
  let list
  try {
    list = JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch (error) {
    return { problem: `${listUrl} is not JSON (${error.message})` }
  }
  if (!Array.isArray(list)) return { problem: `${listUrl} is not a list` }
  if (
    !list.every(
      (media) =>
        typeof media?.guid === 'string' &&
        media.derivatives &&
        typeof media.derivatives === 'object'
    )
  ) {
    return { problem: `${listUrl} has an entry without guid or derivatives` }
  }
  return { list }
}

const problems = []
// List URL -> the pages whose grid names it
const named = new Map()
let photos = 0
for (const file of walk(outDir).filter((file) => file.endsWith('.html'))) {
  const page = `/${path.relative(outDir, file)}`
  const html = fs.readFileSync(file, 'utf8')
  const grids = html.match(/<div\b[^>]*\sdata-photo-list="[^"]*"[^>]*>/g) ?? []
  if (grids.length === 0) continue
  if (grids.length > 1) {
    problems.push(`${page}: ${grids.length} album grids, expected one`)
    continue
  }
  const listUrl = attribute(grids[0], 'data-photo-list')
  named.set(listUrl, [...(named.get(listUrl) ?? []), page])
  const total = Number(attribute(grids[0], 'data-photos'))
  if (!Number.isInteger(total) || total < 1) {
    problems.push(`${page}: no photo count on its grid`)
    continue
  }
  photos += total

  const { list, problem } = readList(listUrl)
  if (problem) {
    problems.push(`${page}: ${problem}`)
    continue
  }
  if (list.length !== total) {
    problems.push(
      `${page}: ${listUrl} holds ${list.length} photos, the page says ${total}`
    )
    continue
  }

  const labels = (html.match(/<button\b[^>]*>/g) ?? [])
    .filter((tag) => /\sclass="ride-medias-image[\s"]/.test(tag))
    .map((tag) => attribute(tag, 'aria-label'))
  const expected = Math.min(total, InitialMedias)
  if (labels.length !== expected) {
    problems.push(
      `${page}: shows ${labels.length} photos, expected its first ${expected} of ${total}`
    )
    continue
  }
  const wrong = labels.findIndex(
    (label, index) => label !== tileLabel(list[index], index)
  )
  if (wrong >= 0) {
    problems.push(
      `${page}: tile ${wrong + 1} is "${labels[wrong]}", the list's photo ${wrong + 1} is "${tileLabel(list[wrong], wrong)}"`
    )
  }
}

// Every list with photos belongs to exactly one page
const listDir = path.join(outDir, ListDir)
const listFiles = fs.existsSync(listDir)
  ? fs.readdirSync(listDir).filter((name) => name.endsWith('.json'))
  : []
for (const name of listFiles) {
  const listUrl = `/${ListDir}/${name}`
  const pages = named.get(listUrl) ?? []
  if (pages.length > 1) {
    problems.push(
      `${listUrl}: named by ${pages.length} pages, ${pages.join(', ')}`
    )
    continue
  }
  if (pages.length === 1) continue
  const { list, problem } = readList(listUrl)
  if (problem) problems.push(problem)
  else if (list.length > 0) {
    problems.push(
      `${listUrl} holds ${list.length} photos, but no page shows them`
    )
  }
}

// Album grids changed shape and the check has gone blind
if (named.size === 0 && !offline) problems.push('no album grid found')

if (problems.length > 0) {
  console.error(`check-photo-lists: ${problems.length} problem(s) found`)
  for (const problem of problems) console.error(`  ${problem}`)
  process.exit(1)
}
console.log(
  `check-photo-lists: ${named.size} album pages and their lists of ${photos} photos agree`
)
