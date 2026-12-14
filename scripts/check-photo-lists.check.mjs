#!/usr/bin/env node
// Self-check for the photo list check: runs check-photo-lists.mjs on an export
// written here, with one album page. First step of `yarn check-photo-lists`.
import assert from 'node:assert'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { InitialMedias } from '../components/mediaBatches.ts'

const script = fileURLToPath(new URL('check-photo-lists.mjs', import.meta.url))
const out = fs.mkdtempSync(path.join(os.tmpdir(), 'check-photo-lists-'))
const page = path.join(out, 'gallery', 'zoo', 'index.html')
const list = path.join(out, 'photos', 'zoo.json')
fs.mkdirSync(path.dirname(page), { recursive: true })
fs.mkdirSync(path.dirname(list), { recursive: true })

const medias = (count) =>
  Array.from({ length: count }, (_, index) => ({
    guid: `photo-${index}`,
    derivatives: { 342: { checksum: `c${index}` } }
  }))
// An album page as React writes it: the grid, then a tile per first photo
const albumPage = (total, tiles = Math.min(total, InitialMedias)) =>
  `<div class="ride-medias" data-photos="${total}" data-photo-list="/photos/zoo.json">` +
  Array.from(
    { length: tiles },
    (_, index) =>
      `<button type="button" aria-label="Open photo ${index + 1}" class="ride-medias-image${index % 13 === 0 ? ' ride-medias-super-square' : ''}"></button>`
  ).join('') +
  '</div>'

const run = (html, json, env = {}) => {
  fs.writeFileSync(page, html)
  if (json === undefined) fs.rmSync(list, { force: true })
  else fs.writeFileSync(list, json)
  const { status, stdout, stderr } = spawnSync(
    process.execPath,
    [script, out],
    { encoding: 'utf8', env: { ...process.env, BLOG_OFFLINE: '', ...env } }
  )
  return { status, output: stdout + stderr }
}
const fails = (result, message) => {
  assert.equal(result.status, 1, result.output)
  assert.ok(result.output.includes(message), result.output)
}

try {
  assert.equal(run(albumPage(3), JSON.stringify(medias(3))).status, 0)
  // A long album shows its first photos and lists them all
  const long = run(albumPage(60), JSON.stringify(medias(60)))
  assert.equal(long.status, 0, long.output)
  assert.ok(long.output.includes('lists of 60 photos agree'), long.output)

  fails(
    run(albumPage(60), JSON.stringify(medias(48))),
    '/photos/zoo.json holds 48 photos, the page says 60'
  )
  fails(run(albumPage(3), undefined), 'its photo list /photos/zoo.json is missing')
  fails(run(albumPage(3), '[{"guid"'), '/photos/zoo.json is not JSON')
  fails(run(albumPage(3), '{}'), '/photos/zoo.json is not a list')
  fails(
    run(albumPage(2), JSON.stringify([{ guid: 'a', derivatives: {} }, {}])),
    'has an entry without guid or derivatives'
  )
  // The page lost its first photos (a server component reading a client
  // module's constant gets nothing)
  fails(
    run(albumPage(60, 0), JSON.stringify(medias(60))),
    'shows 0 photos, expected its first 48 of 60'
  )
  fails(
    run(albumPage(3) + albumPage(3), JSON.stringify(medias(3))),
    '2 album grids, expected one'
  )
  // No grid anywhere: the check has gone blind, unless the export is offline
  fails(run('<p>No photos</p>', undefined), 'no album grid found')
  assert.equal(
    run('<p>No photos</p>', undefined, { BLOG_OFFLINE: '1' }).status,
    0
  )
  console.log('check-photo-lists.check: ok')
} finally {
  fs.rmSync(out, { recursive: true, force: true })
}
