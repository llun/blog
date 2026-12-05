#!/usr/bin/env node
// Self-check for the share image check: runs check-links.mjs on a one-page
// export written here. First step of `yarn check-links`.
import assert from 'node:assert'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const script = fileURLToPath(new URL('check-links.mjs', import.meta.url))
const out = fs.mkdtempSync(path.join(os.tmpdir(), 'check-links-'))

const run = (html) => {
  fs.writeFileSync(path.join(out, 'index.html'), html)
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
        '  /index.html: missing share image https://www.llun.me/missing.jpg\n'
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
      one.output.includes('/index.html: missing share image /missing.jpg'),
      one.output
    )
  }
  // The site's other origin
  assert.equal(share('https://llun.me/missing.jpg').status, 1)

  const malformed = share('https://www.llun.me/100%.jpg')
  assert.equal(malformed.status, 1)
  assert.ok(
    malformed.output.includes(
      '/index.html: invalid URL https://www.llun.me/100%.jpg'
    ),
    malformed.output
  )

  const blind = run('<p>No share image tags</p>')
  assert.equal(blind.status, 1)
  assert.ok(blind.output.includes('no og:image or twitter:image tag found'))
} finally {
  fs.rmSync(out, { recursive: true })
}
console.log('check-links: the share image check catches a missing image')
