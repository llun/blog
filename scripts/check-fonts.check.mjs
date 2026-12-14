#!/usr/bin/env node
// Self-check for the font coverage check: runs check-fonts.mjs on an export
// written here against the real app/fonts/fonts.css. First step of
// `yarn check-fonts`.
import assert from 'node:assert'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const script = fileURLToPath(new URL('check-fonts.mjs', import.meta.url))
const fonts = fileURLToPath(new URL('../app/fonts/fonts.css', import.meta.url))
const out = fs.mkdtempSync(path.join(os.tmpdir(), 'check-fonts-'))
const page = path.join(out, 'posts', 'ride', 'index.html')
fs.mkdirSync(path.dirname(page), { recursive: true })

const run = (html) => {
  fs.writeFileSync(page, html)
  const { status, stdout, stderr } = spawnSync(
    process.execPath,
    [script, out, fonts],
    { encoding: 'utf8' }
  )
  return { status, output: stdout + stderr }
}

try {
  // Latin Extended-A is in the cut file; Thai, emoji and arrows were never
  // Noto Sans' to draw
  assert.equal(
    run('<p>Ljubljana, Bohinj, Kranjska Gora: č š ž ő — “ok” 😀 → แนท</p>')
      .status,
    0
  )
  // Text that is not shown doesn't count
  assert.equal(
    run('<script>"ș"</script><style>p::after{content:"ș"}</style><!-- ș -->')
      .status,
    0
  )

  // Latin Extended-B letters are not in the cut file
  const missing = run('<p>Constanța, Mơ</p>')
  assert.equal(missing.status, 1)
  assert.ok(
    missing.output.includes(
      '  U+01A1 ơ on /posts/ride/index.html\n' +
        '  U+021B ț on /posts/ride/index.html\n'
    ),
    missing.output
  )
  // Character references are read too
  assert.ok(
    run('<p>Constan&#x21B;a</p>').output.includes('U+021B ț'),
    'hex reference'
  )
  assert.ok(run('<p>Constan&#539;a</p>').output.includes('U+021B ț'))
  console.log('check-fonts.check: ok')
} finally {
  fs.rmSync(out, { recursive: true, force: true })
}
