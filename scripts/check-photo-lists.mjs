#!/usr/bin/env node
// Album pages carry their first photos and say how many the album has
// (data-photos on the grid); the rest come from the JSON list the grid names
// (data-photo-list). Fails the export when a list is missing, unreadable or
// holds a different number of photos than its page says, or when a page shows
// fewer of its first photos than it should.
//
// Usage: node scripts/check-photo-lists.mjs [outDir]
import fs from 'node:fs'
import path from 'node:path'

import { InitialMedias } from '../components/mediaBatches.ts'

const outDir = path.resolve(process.argv[2] ?? 'out')
// With BLOG_OFFLINE every album is empty, so no page has a grid
const offline = ['1', 'true', 'yes'].includes(
  (process.env.BLOG_OFFLINE ?? '').toLowerCase()
)

const walk = (dir) =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name)
    return entry.isDirectory() ? walk(full) : [full]
  })

const attribute = (tag, name) =>
  new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1]

const problems = []
let grids = 0
let photos = 0
for (const file of walk(outDir).filter((file) => file.endsWith('.html'))) {
  const page = `/${path.relative(outDir, file)}`
  const html = fs.readFileSync(file, 'utf8')
  const tags = html.match(/<div\b[^>]*\sdata-photo-list="[^"]*"[^>]*>/g) ?? []
  if (tags.length === 0) continue
  if (tags.length > 1) {
    problems.push(`${page}: ${tags.length} album grids, expected one`)
    continue
  }
  grids++
  const listUrl = attribute(tags[0], 'data-photo-list')
  const total = Number(attribute(tags[0], 'data-photos'))
  if (!Number.isInteger(total) || total < 1) {
    problems.push(`${page}: no photo count on its grid`)
    continue
  }
  photos += total

  const tiles = (html.match(/<button\b[^>]*\sclass="ride-medias-image[\s"]/g) ?? [])
    .length
  const expected = Math.min(total, InitialMedias)
  if (tiles !== expected) {
    problems.push(
      `${page}: shows ${tiles} photos, expected its first ${expected} of ${total}`
    )
  }

  const listFile = path.join(outDir, listUrl)
  if (!listUrl.startsWith('/') || !fs.existsSync(listFile)) {
    problems.push(`${page}: its photo list ${listUrl} is missing`)
    continue
  }
  let list
  try {
    list = JSON.parse(fs.readFileSync(listFile, 'utf8'))
  } catch (error) {
    problems.push(`${page}: ${listUrl} is not JSON (${error.message})`)
    continue
  }
  if (!Array.isArray(list)) {
    problems.push(`${page}: ${listUrl} is not a list`)
  } else if (list.length !== total) {
    problems.push(
      `${page}: ${listUrl} holds ${list.length} photos, the page says ${total}`
    )
  } else if (
    !list.every(
      (media) =>
        typeof media?.guid === 'string' &&
        media.derivatives &&
        typeof media.derivatives === 'object'
    )
  ) {
    problems.push(`${page}: ${listUrl} has an entry without guid or derivatives`)
  }
}

// Album grids changed shape and the check has gone blind
if (grids === 0 && !offline) problems.push('no album grid found')

if (problems.length > 0) {
  console.error(`check-photo-lists: ${problems.length} problem(s) found`)
  for (const problem of problems) console.error(`  ${problem}`)
  process.exit(1)
}
console.log(
  `check-photo-lists: ${grids} album pages and their lists of ${photos} photos agree`
)
