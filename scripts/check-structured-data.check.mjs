#!/usr/bin/env node
// Self-check for the JSON-LD image check: runs check-structured-data.mjs on an
// export written here, with a home page and one album page. First step of
// `yarn check-structured-data`.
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

const run = () => {
  const { status, stdout, stderr } = spawnSync(
    process.execPath,
    [script, out],
    { encoding: 'utf8' }
  )
  return { status, output: stdout + stderr }
}

const write = (file, graph) => {
  fs.mkdirSync(path.dirname(path.join(out, file)), { recursive: true })
  fs.writeFileSync(
    path.join(out, file),
    `<script type="application/ld+json">${JSON.stringify({
      '@context': 'https://schema.org',
      '@graph': [
        ...graph,
        {
          '@type': 'BreadcrumbList',
          itemListElement: [{ '@type': 'ListItem' }]
        }
      ]
    })}</script>`
  )
}

// A home page whose Person has this image, and an album page that may name a
// primaryImageOfPage
const check = (image, primaryImageOfPage) => {
  write('index.html', [
    { '@type': 'WebSite', name: 'Site', url: site },
    { '@type': 'Person', name: 'Me', url: site, image, sameAs: [site] }
  ])
  write('birds/robin/index.html', [
    {
      '@type': 'ImageGallery',
      name: 'Robin',
      description: 'Photos',
      url: `${site}/birds/robin/`,
      primaryImageOfPage
    }
  ])
  return run()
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
      `1 problem(s) found\n  /birds/robin: ImageGallery image ${gone} is not in the export\n`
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

  // An original and its translation name each other
  const posting = (pathname, extra) => ({
    '@type': 'BlogPosting',
    '@id': `${site}${pathname}#post`,
    headline: 'Post',
    description: 'A post',
    datePublished: '2025-01-01',
    dateModified: '2025-01-01',
    author: { '@id': `${site}/#person` },
    image: here,
    mainEntityOfPage: { '@id': `${site}${pathname}` },
    keywords: [],
    inLanguage: 'th',
    ...extra
  })
  const translated = (originalExtra, translationExtra) => {
    check(here)
    write('posts/a/index.html', [posting('/posts/a/', originalExtra)])
    write('posts/a/en/index.html', [posting('/posts/a/en/', translationExtra)])
    const result = run()
    fs.rmSync(path.join(out, 'posts'), { recursive: true })
    return result
  }
  const toOriginal = { translationOfWork: { '@id': `${site}/posts/a/#post` } }
  const toTranslation = {
    workTranslation: [{ '@id': `${site}/posts/a/en/#post` }]
  }
  assert.equal(translated(toTranslation, toOriginal).status, 0)
  // An unreviewed machine translation names its original, but not back
  assert.equal(translated({}, toOriginal).status, 0)
  const oneWay = translated(toTranslation, {})
  assert.equal(oneWay.status, 1)
  assert.ok(
    oneWay.output.includes(
      '/posts/a: /posts/a/en does not name this post as its original'
    ),
    oneWay.output
  )
  const dangling = translated(
    {},
    {
      translationOfWork: { '@id': `${site}/posts/b/#post` }
    }
  )
  assert.ok(
    dangling.output.includes(
      `/posts/a/en: translationOfWork ${site}/posts/b/#post is not a post`
    ),
    dangling.output
  )

  // hreflang links: each version names the same set, itself included
  const withHead = (file, links, extra = '', lang) => {
    const full = path.join(out, file)
    const html = fs.readFileSync(full, 'utf8')
    fs.writeFileSync(
      full,
      `<html lang="${lang}"><head>${extra}${links
        .map(
          ([lang, href]) =>
            `<link rel="alternate" hrefLang="${lang}" href="${site}${href}"/>`
        )
        .join('')}</head>${html}`
    )
  }
  const set = [
    ['th', '/posts/a/'],
    ['en', '/posts/a/en/'],
    ['x-default', '/posts/a/']
  ]
  const hreflang = (
    originalLinks,
    translationLinks,
    extra,
    originalLang = 'th'
  ) => {
    check(here)
    write('posts/a/index.html', [posting('/posts/a/', toTranslation)])
    write('posts/a/en/index.html', [posting('/posts/a/en/', toOriginal)])
    withHead('posts/a/index.html', originalLinks, '', originalLang)
    withHead('posts/a/en/index.html', translationLinks, extra, 'en')
    const result = run()
    fs.rmSync(path.join(out, 'posts'), { recursive: true })
    return result
  }
  assert.equal(hreflang(set, set).status, 0)
  const partial = hreflang(set, set.slice(1))
  assert.ok(
    partial.output.includes(
      '/posts/a: hreflang en /posts/a/en lists a different set'
    ),
    partial.output
  )
  assert.ok(
    hreflang(set, []).output.includes(
      '/posts/a: hreflang en /posts/a/en has no hreflang links back'
    )
  )
  assert.ok(
    hreflang(set.slice(0, 2), set.slice(0, 2)).output.includes(
      '/posts/a: hreflang links have no x-default'
    )
  )
  assert.ok(
    hreflang(
      set,
      set,
      '<meta name="robots" content="noindex, follow"/>'
    ).output.includes('/posts/a/en: noindex page has hreflang links')
  )

  // A Thai original whose <html lang> still says English
  assert.ok(
    hreflang(set, set, '', 'en').output.includes(
      '/posts/a: html lang en differs from its hreflang th'
    )
  )

  // No image anywhere: only the album page is left, and it need not name one
  check()
  fs.rmSync(path.join(out, 'index.html'))
  const blind = run()
  assert.equal(blind.status, 1)
  assert.ok(
    blind.output.includes(
      '1 problem(s) found\n  no image found in any JSON-LD\n'
    ),
    blind.output
  )
} finally {
  fs.rmSync(out, { recursive: true })
}
console.log(
  'check-structured-data: the image, translation and hreflang checks catch their cases'
)
