#!/usr/bin/env node
// Self-check for the theme check: runs check-theme.mjs on small exports
// written here, with the real scripts. First step of `yarn check-theme`.
import assert from 'node:assert'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { PHOTO_SCRIPT } from '../components/photoScript.ts'
import { THEME_SCRIPT } from '../components/themeScript.ts'

const script = fileURLToPath(new URL('check-theme.mjs', import.meta.url))
const out = fs.mkdtempSync(path.join(os.tmpdir(), 'check-theme-'))

const page = ({ head = [THEME_SCRIPT], body = '' } = {}) =>
  `<!DOCTYPE html><html lang="en"><head><meta charSet="utf-8"/>${head
    .map((source) => `<script>${source}</script>`)
    .join(
      ''
    )}<script src="/_next/static/chunks/a.js" async=""></script></head><body>${body}` +
  // The page data repeats the theme script's text
  `<script>self.__next_f.push([1,${JSON.stringify(THEME_SCRIPT)}])</script></body></html>`
const album =
  '<div class="ride-medias" data-photos="3" data-photo-list="/photos/zoo.json"></div>'

// Writes an export holding just these pages, then checks it
const run = (files) => {
  fs.rmSync(out, { recursive: true, force: true })
  fs.mkdirSync(out, { recursive: true })
  for (const [name, content] of Object.entries(files)) {
    const file = path.join(out, name)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, content)
  }
  const { status, stdout, stderr } = spawnSync(
    process.execPath,
    [script, out],
    { encoding: 'utf8' }
  )
  return { status, output: stdout + stderr }
}
const passes = (result, message) => {
  assert.equal(result.status, 0, result.output)
  assert.ok(result.output.includes(message), result.output)
}
const fails = (result, message) => {
  assert.equal(result.status, 1, result.output)
  assert.ok(result.output.includes(message), result.output)
}
// A script that sets the theme but runs no menu
const applyOnly = `(() => {
  const root = document.documentElement
  const saved = localStorage.getItem('theme') || 'system'
  const theme = saved === 'system' ? (matchMedia('').matches ? 'dark' : 'light') : saved
  root.classList.add(theme)
  root.style.colorScheme = theme
  root.setAttribute('data-theme-choice', saved)
})()`

try {
  passes(
    run({
      'index.html': page(),
      'gallery/zoo/index.html': page({
        head: [`${THEME_SCRIPT};${PHOTO_SCRIPT}`],
        body: album
      })
    }),
    'the theme script on 2 pages runs on its own'
  )
  // Next's own 404 page has none of the site's layouts
  passes(
    run({
      'index.html': page(),
      '404.html':
        '<!DOCTYPE html><html><head></head><body><h1 class="next-error-h1">404</h1></body></html>'
    }),
    "on 1 pages runs on its own and sets each saved theme (1 of Next's own 404 pages left out)"
  )

  fails(
    run({ 'index.html': page({ head: [] }) }),
    '/index.html: 0 theme scripts'
  )
  fails(
    run({ 'index.html': page({ head: [THEME_SCRIPT, THEME_SCRIPT] }) }),
    '/index.html: 2 theme scripts'
  )
  fails(
    run({
      'index.html': page({ head: [], body: `<script>${THEME_SCRIPT}</script>` })
    }),
    '/index.html: the theme script is outside <head>'
  )
  // The build's copy uses something from outside the function
  fails(
    run({
      'index.html': page({
        head: [`(() => { 'data-theme-choice'; _interop_helper() })()`]
      })
    }),
    'the theme script throws (_interop_helper is not defined)'
  )
  fails(
    run({
      'index.html': page({
        head: [
          `(() => { 'data-theme-choice'; document.addEventListener('click', () => {}) })()`
        ]
      })
    }),
    'saved dark, system light: the theme script set class "", color-scheme undefined and data-theme-choice undefined, expected dark, dark and dark'
  )
  fails(
    run({ 'index.html': page({ head: [applyOnly] }) }),
    "the theme script doesn't listen for document click, document keydown, window storage"
  )
  fails(
    run({ 'gallery/zoo/index.html': page({ body: album }) }),
    '/gallery/zoo/index.html: an album page without the photo script'
  )
  fails(run({}), 'no exported page found')
  console.log('check-theme.check: ok')
} finally {
  fs.rmSync(out, { recursive: true, force: true })
}
