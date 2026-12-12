#!/usr/bin/env node
// Self-check for the share image check: runs check-links.mjs on an export
// written here, with one album page. First step of `yarn check-links`.
import assert from 'node:assert'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const script = fileURLToPath(new URL('check-links.mjs', import.meta.url))
const out = fs.mkdtempSync(path.join(os.tmpdir(), 'check-links-'))
const page = path.join(out, 'birds', 'robin', 'index.html')
fs.mkdirSync(path.dirname(page), { recursive: true })

const run = (html) => {
  fs.writeFileSync(page, html)
  const { status, stdout, stderr } = spawnSync(
    process.execPath,
    [script, out],
    { encoding: 'utf8' }
  )
  return { status, output: stdout + stderr }
}
const share = (image, twitter = image) =>
  run(
    `<meta property="og:image" content="${image}"/>` +
      // Not a share image: only the tag named exactly og:image is one
      '<meta property="og:image:width" content="1200"/>' +
      `<meta name="twitter:image" content="${twitter}"/>`
  )

try {
  fs.writeFileSync(path.join(out, 'card.jpg'), '')
  assert.equal(share('https://www.llun.me/card.jpg').status, 0)
  assert.equal(share('/card.jpg').status, 0)
  // An image on another host is not ours to check
  assert.equal(share('https://example.com/missing.jpg').status, 0)

  const missing = share('https://www.llun.me/missing.jpg')
  assert.equal(missing.status, 1)
  assert.ok(
    missing.output.includes(
      '1 problem(s) found\n' +
        '  /birds/robin/index.html: missing share image https://www.llun.me/missing.jpg\n'
    ),
    missing.output
  )

  // Each tag is read by itself, whatever its quotes and attribute order
  for (const one of [
    share('/card.jpg', '/missing.jpg'),
    share('/missing.jpg', '/card.jpg'),
    run("<meta content='/missing.jpg' property='og:image'>")
  ]) {
    assert.ok(
      one.output.includes(
        '/birds/robin/index.html: missing share image /missing.jpg'
      ),
      one.output
    )
  }
  // The site's other origin
  assert.equal(share('https://llun.me/missing.jpg').status, 1)

  const malformed = share('https://www.llun.me/100%.jpg')
  assert.equal(malformed.status, 1)
  assert.ok(
    malformed.output.includes(
      '/birds/robin/index.html: invalid URL https://www.llun.me/100%.jpg'
    ),
    malformed.output
  )

  // A canonical or hreflang link to a page without its slash redirects
  const slashless = run(
    '<meta property="og:image" content="/card.jpg"/>' +
      '<link rel="alternate" hrefLang="th" href="https://www.llun.me/birds/robin"/>'
  )
  assert.equal(slashless.status, 1)
  assert.ok(
    slashless.output.includes(
      '/birds/robin/index.html: https://www.llun.me/birds/robin is missing its trailing slash'
    ),
    slashless.output
  )
  assert.equal(
    run(
      '<meta property="og:image" content="/card.jpg"/>' +
        '<link rel="canonical" href="https://www.llun.me/birds/robin/"/>'
    ).status,
    0
  )

  const blind = run('<p>No share image tags</p>')
  assert.equal(blind.status, 1)
  assert.ok(blind.output.includes('no og:image or twitter:image tag found'))
} finally {
  fs.rmSync(out, { recursive: true })
}
console.log(
  'check-links: the share image and page link checks catch a missing image and slash'
)
