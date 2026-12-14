#!/usr/bin/env node
// Self-check for the font coverage check: runs check-fonts.mjs on an export
// written here, against the real app/fonts/fonts.css and its files. First
// step of `yarn check-fonts`.
import assert from 'node:assert'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const script = fileURLToPath(new URL('check-fonts.mjs', import.meta.url))
const fontsDir = fileURLToPath(new URL('../app/fonts/', import.meta.url))
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'check-fonts-'))
const out = path.join(temp, 'out')
const page = path.join(out, 'posts', 'ride', 'index.html')
fs.mkdirSync(path.dirname(page), { recursive: true })

const run = (html, fonts = path.join(fontsDir, 'fonts.css')) => {
  fs.writeFileSync(page, html)
  const { status, stdout, stderr } = spawnSync(
    process.execPath,
    [script, out, fonts],
    { encoding: 'utf8' }
  )
  return { status, output: stdout + stderr }
}
const fails = (html, ...characters) => {
  const result = run(html)
  assert.equal(result.status, 1, result.output)
  for (const character of characters) {
    assert.ok(result.output.includes(character), result.output)
  }
  return result
}

try {
  // Latin Extended-A is in the cut file; Thai, emoji, arrows and a hair space
  // were never Noto Sans' to draw
  assert.equal(
    run('<p>Ljubljana, Kranjska Gora: č š ž ő — “ok” 😀 → แนท .</p>')
      .status,
    0
  )
  // Text that is not shown doesn't count
  assert.equal(
    run(
      '<p>Gora</p><script>"ș"</script><style>p::after{content:"ș"}</style>' +
        '<!-- <p>ș</p> --><script type="application/ld+json">"ș"</script>'
    ).status,
    0
  )

  // Latin Extended-B letters are not in the cut file
  fails('<p>Constanța, Mơ</p>', '  U+01A1 ơ on /posts/ride/index.html\n')
  fails('<p>Constanța, Mơ</p>', '  U+021B ț on /posts/ride/index.html\n')
  // Text between scripts is shown; script text is not, whatever its type
  const between = fails(
    '<script>a</script><p>Constanța</p><script type="application/ld+json">"ș"</script>',
    'U+021B ț'
  )
  assert.ok(!between.output.includes('U+0219'), between.output)
  // A comment that mentions <style> hides only itself
  fails(
    '<p>Gora</p><!-- <style> --><h1>Constanța</h1><style>p{}</style>',
    'U+021B ț'
  )
  // İ lowercases to two characters; positions after it must still line up
  fails(
    '<title>İstanbul İzmir</title>' +
      '<script type="application/ld+json">{"name":"İstanbul İİİİİİİİ"}</script>' +
      '<h1>Constanța</h1>',
    'U+021B ț'
  )
  // Character references, numeric and named; the uncut latin-ext file drew †
  fails('<p>Constan&#x21B;a</p>', 'U+021B ț')
  fails('<p>Constan&#539;a</p>', 'U+021B ț')
  fails('<p>&dagger;</p>', 'U+2020 †')

  // A range that claims a letter its file lacks doesn't cover it
  const fonts = path.join(temp, 'fonts')
  fs.cpSync(fontsDir, fonts, { recursive: true })
  const css = path.join(fonts, 'fonts.css')
  const source = fs.readFileSync(css, 'utf8')
  assert.ok(source.includes('unicode-range: U+0100-017F;'))
  fs.writeFileSync(
    css,
    source.replace('unicode-range: U+0100-017F;', 'unicode-range: U+0100-024F;')
  )
  const claimed = run('<p>Constanța</p>', css)
  assert.equal(claimed.status, 1, claimed.output)
  assert.ok(claimed.output.includes('U+021B ț'), claimed.output)
  // and a letter its file has, outside the face's range, isn't drawn by it
  fs.writeFileSync(
    css,
    source.replace('unicode-range: U+0100-017F;', 'unicode-range: U+0100-010C;')
  )
  const outside = run('<p>Ljubljana, Bohinj, č</p>', css)
  assert.equal(outside.status, 1, outside.output)
  assert.ok(outside.output.includes('U+010D č'), outside.output)

  // No Latin text at all means the text reading broke
  const empty = run('<p>แนท</p>')
  assert.equal(empty.status, 1, empty.output)
  assert.ok(empty.output.includes('no Latin text found'), empty.output)
  console.log('check-fonts.check: ok')
} finally {
  fs.rmSync(temp, { recursive: true, force: true })
}
