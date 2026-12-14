#!/usr/bin/env node
// Self-check for the photo list check: runs check-photo-lists.mjs on small
// exports written here. First step of `yarn check-photo-lists`.
import assert from 'node:assert'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { InitialMedias } from '../components/mediaBatches.ts'

const script = fileURLToPath(new URL('check-photo-lists.mjs', import.meta.url))
const out = fs.mkdtempSync(path.join(os.tmpdir(), 'check-photo-lists-'))

// Photos with saved alt text naming their place in the album, so a tile's
// label shows which photo it is
const medias = (count, captions = {}) =>
  Array.from({ length: count }, (_, index) => ({
    guid: `photo-${index}`,
    type: 'image',
    ...(index in captions ? { caption: captions[index] } : {}),
    info: { alt: `photo ${index + 1}` },
    derivatives: { 342: { checksum: `c${index}` } }
  }))

// React escapes these in attribute values
const escape = (text) =>
  text
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#x27;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')

// An album page as React writes it: the grid, then a tile per first photo,
// labelled with its caption, its alt text or its number
const albumPage = (
  list,
  { name = 'zoo', tiles = list.slice(0, InitialMedias) } = {}
) =>
  `<div class="ride-medias" data-photos="${list.length}" data-photo-list="/photos/${name}.json">` +
  tiles
    .map((media, index) => {
      const description = media.caption?.trim() || media.info?.alt
      const label = `Open ${description || `${media.type === 'video' ? 'video' : 'photo'} ${index + 1}`}`
      return `<button type="button" aria-label="${escape(label)}" class="ride-medias-image${index % 13 === 0 ? ' ride-medias-super-square' : ''}"></button>`
    })
    .join('') +
  '</div>'

// Writes an export holding just these files, then checks it
const run = (files, env = {}) => {
  fs.rmSync(out, { recursive: true, force: true })
  for (const [name, content] of Object.entries(files)) {
    const file = path.join(out, name)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, content)
  }
  const { status, stdout, stderr } = spawnSync(
    process.execPath,
    [script, out],
    { encoding: 'utf8', env: { ...process.env, BLOG_OFFLINE: '', ...env } }
  )
  return { status, output: stdout + stderr }
}
// One album page, gallery/zoo/, and its list (undefined: no list file)
const zoo = (html, json) => ({
  'gallery/zoo/index.html': html,
  ...(json === undefined ? {} : { 'photos/zoo.json': json })
})
const passes = (result, message) => {
  assert.equal(result.status, 0, result.output)
  assert.ok(result.output.includes(message), result.output)
}
const fails = (result, message) => {
  assert.equal(result.status, 1, result.output)
  assert.ok(result.output.includes(message), result.output)
}

try {
  const three = medias(3)
  passes(
    run(zoo(albumPage(three), JSON.stringify(three))),
    '1 album pages and their lists of 3 photos agree'
  )
  // A long album shows its first photos and lists them all
  const sixty = medias(60)
  passes(
    run(zoo(albumPage(sixty), JSON.stringify(sixty))),
    'lists of 60 photos agree'
  )
  // Labels come from captions, unescaped as the page wrote them
  const captioned = medias(5, { 2: `Fish & "chips" <3 it's` })
  passes(
    run(zoo(albumPage(captioned), JSON.stringify(captioned))),
    'lists of 5 photos agree'
  )
  // Without caption or alt text a tile is named by its number
  const plain = [
    { guid: 'a', type: 'image', derivatives: {} },
    { guid: 'b', type: 'video', derivatives: {} },
    { guid: 'c', type: 'image', caption: '  ', derivatives: {} }
  ]
  passes(
    run(zoo(albumPage(plain), JSON.stringify(plain))),
    'lists of 3 photos agree'
  )
  // Two albums, and one with no photos: no grid, an empty list
  passes(
    run({
      ...zoo(albumPage(three), JSON.stringify(three)),
      'gallery/park/index.html': albumPage(sixty, { name: 'park' }),
      'photos/park.json': JSON.stringify(sixty),
      'gallery/empty/index.html': '<p>No photos</p>',
      'photos/empty.json': '[]'
    }),
    '2 album pages and their lists of 63 photos agree'
  )

  fails(
    run(zoo(albumPage(sixty), JSON.stringify(medias(48)))),
    '/photos/zoo.json holds 48 photos, the page says 60'
  )
  fails(
    run(zoo(albumPage(three), undefined)),
    'its photo list /photos/zoo.json is missing'
  )
  fails(run(zoo(albumPage(three), '[{"guid"')), '/photos/zoo.json is not JSON')
  fails(run(zoo(albumPage(three), '{}')), '/photos/zoo.json is not a list')
  const broken = [{ guid: 'a', derivatives: {} }, {}]
  fails(
    run(zoo(albumPage(broken), JSON.stringify(broken))),
    'has an entry without guid or derivatives'
  )
  fails(
    run(
      zoo(
        '<div class="ride-medias" data-photo-list="/photos/zoo.json"></div>',
        JSON.stringify(three)
      )
    ),
    'no photo count on its grid'
  )
  // The page shows other photos than the list's first, or in another order
  const five = medias(5)
  fails(
    run(
      zoo(albumPage(five, { tiles: [...five].reverse() }), JSON.stringify(five))
    ),
    `tile 1 is "Open photo 5", the list's photo 1 is "Open photo 1"`
  )
  fails(
    run(zoo(albumPage(captioned), JSON.stringify(five))),
    `tile 3 is "Open Fish & "chips" <3 it's", the list's photo 3 is "Open photo 3"`
  )
  // The page lost its first photos (a server component reading a client
  // module's constant gets nothing), or shows only one batch
  fails(
    run(zoo(albumPage(sixty, { tiles: [] }), JSON.stringify(sixty))),
    'shows 0 photos, expected its first 48 of 60'
  )
  fails(
    run(
      zoo(
        albumPage(sixty, { tiles: sixty.slice(0, 24) }),
        JSON.stringify(sixty)
      )
    ),
    'shows 24 photos, expected its first 48 of 60'
  )
  // A page that lost its grid leaves its list behind
  fails(
    run({
      ...zoo('<p>No photos</p>', JSON.stringify(three)),
      'gallery/park/index.html': albumPage(three, { name: 'park' }),
      'photos/park.json': JSON.stringify(three)
    }),
    '/photos/zoo.json holds 3 photos, but no page shows them'
  )
  fails(
    run({
      ...zoo(albumPage(three), JSON.stringify(three)),
      'gallery/park/index.html': albumPage(three)
    }),
    '/photos/zoo.json: named by 2 pages'
  )
  fails(
    run(zoo(albumPage(three) + albumPage(three), JSON.stringify(three))),
    '2 album grids, expected one'
  )
  // No grid anywhere: the check has gone blind, unless the export is offline
  fails(run(zoo('<p>No photos</p>', undefined)), 'no album grid found')
  passes(
    run(zoo('<p>No photos</p>', '[]'), { BLOG_OFFLINE: '1' }),
    '0 album pages'
  )
  console.log('check-photo-lists.check: ok')
} finally {
  fs.rmSync(out, { recursive: true, force: true })
}
