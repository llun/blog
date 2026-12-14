#!/usr/bin/env node
// Self-check for the theme check: runs check-theme.mjs on small exports
// written here, with the real scripts and copies of them that each break one
// thing. First step of `yarn check-theme`.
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

// The menu as ThemeToggle renders it, without its icons
const menu = (options = ['light', 'dark', 'system']) =>
  '<div class="relative" data-theme-toggle=""><button type="button" class="theme-toggle" aria-label="Toggle theme" aria-expanded="false" aria-controls="theme-options" data-theme-trigger=""><svg class="theme-icon theme-icon-system"></svg></button>' +
  '<div class="theme-toggle-modal" aria-hidden="true" data-theme-panel="" data-theme-backdrop="" hidden=""></div>' +
  '<div class="theme-toggle-modal-content" data-theme-panel="" hidden=""><div class="theme-toggle-modal-button-container" id="theme-options" role="group" aria-label="Theme">' +
  options
    .map(
      (value) =>
        `<button type="button" class="theme-toggle-modal-button" aria-label="${value}" aria-pressed="false" data-theme-option="${value}"><span>${value}</span></button>`
    )
    .join('') +
  '</div></div></div>'
const page = ({ head = [THEME_SCRIPT], body = '', options } = {}) =>
  `<!DOCTYPE html><html lang="en"><head><meta charSet="utf-8"/>${head
    .map((source) => `<script id="theme-script">${source}</script>`)
    .join(
      ''
    )}<script src="/_next/static/chunks/a.js" async=""></script></head>` +
  `<body>${menu(options)}${body}<script>self.__next_f.push([1,"x"])</script></body></html>`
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
// The real script with one thing broken; the replacement must match
const broken = (pattern, replacement) => {
  const source = THEME_SCRIPT.replace(pattern, replacement)
  assert.notEqual(source, THEME_SCRIPT, `${pattern} is not in the theme script`)
  return source
}
const index = (options) => run({ 'index.html': page(options) })

try {
  passes(
    run({
      'index.html': page({
        // Another script that names the attribute is not the theme script
        body: '<script type="application/ld+json">{"description":"data-theme-choice"}</script>'
      }),
      'gallery/zoo/index.html': page({
        head: [`${THEME_SCRIPT};${PHOTO_SCRIPT}`],
        body: album
      })
    }),
    'on 2 pages the theme script runs on its own, sets each saved theme and runs the menu'
  )
  // Next's own 404 page has none of the site's layouts
  passes(
    run({
      'index.html': page(),
      '404.html':
        '<!DOCTYPE html><html><head></head><body><h1 class="next-error-h1">404</h1></body></html>'
    }),
    "(1 of Next's own 404 pages left out)"
  )

  fails(index({ head: [] }), '/index.html: 0 theme scripts')
  fails(
    index({ head: [THEME_SCRIPT, THEME_SCRIPT] }),
    '/index.html: 2 theme scripts'
  )
  fails(
    index({
      head: [],
      body: `<script id="theme-script">${THEME_SCRIPT}</script>`
    }),
    '/index.html: the theme script is outside <head>'
  )
  fails(
    index({ options: ['light', 'dark'] }),
    'the theme menu offers light, dark, expected light, dark, system'
  )
  // The build's copy uses something from outside the function
  fails(
    index({ head: ['(() => { _interop_helper() })()'] }),
    'saved dark, system light: the theme script throws (_interop_helper is not defined)'
  )
  fails(
    index({ head: ['(() => {})()'] }),
    'saved dark, system light: the theme script set class "", color-scheme undefined and data-theme-choice null, expected dark, dark and dark'
  )
  fails(
    index({ head: [broken('[data-theme-trigger],', '[data-theme-nothing],')] }),
    "opening the menu: clicking the menu button doesn't open the menu"
  )
  fails(
    index({ head: [broken(/,\s*true\s*\)/g, ')')] }),
    "the theme script doesn't listen for click, keydown, focusout in the capture phase on the window"
  )
  fails(
    index({
      head: [broken('panel.onclick = () => {}', 'panel.onclick = null')]
    }),
    'the backdrop has no click handler of its own, so iOS Safari sends it no taps'
  )
  fails(
    index({ head: [broken("'focusout'", "'blur'")] }),
    "tabbing out: moving focus out of the menu doesn't close it"
  )
  fails(
    index({ head: [broken("'pageshow'", "'pagehide'")] }),
    'Back from the back/forward cache: the theme is "dark", expected the saved light'
  )
  fails(
    index({
      head: [
        broken('|| chosen', "|| 'system'").replace(
          'return chosen',
          "return 'system'"
        )
      ]
    }),
    `a choice that couldn't be saved: the theme is "light" after a system change, expected the chosen dark`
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
