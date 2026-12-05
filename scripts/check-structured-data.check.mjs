#!/usr/bin/env node
// Self-check for the JSON-LD image check: runs check-structured-data.mjs on a
// one-page export written here. First step of `yarn check-structured-data`.
import assert from 'node:assert'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const script = fileURLToPath(
  new URL('check-structured-data.mjs', import.meta.url)
)
const out = fs.mkdtempSync(path.join(os.tmpdir(), 'check-structured-data-'))
const site = 'https://www.llun.me'

// A home page whose Person has this image, and whose WebSite may name a
// primaryImageOfPage
const check = (image, primaryImageOfPage) => {
  const graph = [
    { '@type': 'WebSite', name: 'Site', url: site, primaryImageOfPage },
    { '@type': 'Person', name: 'Me', url: site, image, sameAs: [site] },
    { '@type': 'BreadcrumbList', itemListElement: [{ '@type': 'ListItem' }] }
  ]
  fs.writeFileSync(
    path.join(out, 'index.html'),
    `<script type="application/ld+json">${JSON.stringify({
      '@context': 'https://schema.org',
      '@graph': graph
    })}</script>`
  )
  const { status, stdout, stderr } = spawnSync(
    process.execPath,
    [script, out],
    { encoding: 'utf8' }
  )
  return { status, output: stdout + stderr }
}
const imageObject = (url, contentUrl = url) => ({
  '@type': 'ImageObject',
  url,
  contentUrl
})

try {
  fs.writeFileSync(path.join(out, 'logo.png'), '')
  const here = `${site}/logo.png`
  const gone = `${site}/missing.png`
  assert.equal(check(here).status, 0)
  assert.equal(check('/logo.png').status, 0)
  assert.equal(check(here, imageObject(here)).status, 0)
  // An image on another host is not ours to check
  assert.equal(check('https://example.com/missing.png').status, 0)

  const missing = check(gone)
  assert.equal(missing.status, 1)
  assert.ok(
    missing.output.includes(
      `1 problem(s) found\n  /: Person image ${gone} is not in the export\n`
    ),
    missing.output
  )

  // An ImageObject is reported once, and looked up by each of its two URLs
  const primary = check(here, imageObject(gone))
  assert.equal(primary.status, 1)
  assert.ok(
    primary.output.includes(
      `1 problem(s) found\n  /: WebSite image ${gone} is not in the export\n`
    ),
    primary.output
  )
  assert.equal(check(here, imageObject(gone, here)).status, 1)
  assert.equal(check(here, imageObject(here, gone)).status, 1)

  // A list of images, the site's other origin, and a folder in place of a file
  const list = check([here, gone])
  assert.ok(
    list.output.includes(`/: Person image ${gone} is not in the export`),
    list.output
  )
  assert.equal(check('https://llun.me/missing.png').status, 1)
  assert.equal(check(`${site}/`).status, 1)

  const malformed = check(`${site}/100%.png`)
  assert.equal(malformed.status, 1)
  assert.ok(malformed.output.includes('is invalid'), malformed.output)

  const blind = check()
  assert.ok(
    blind.output.includes('no image found in any JSON-LD'),
    blind.output
  )
} finally {
  fs.rmSync(out, { recursive: true })
}
console.log('check-structured-data: the image check catches a missing image')
