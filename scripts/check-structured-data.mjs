#!/usr/bin/env node
// Checks the JSON-LD on every exported page: it must parse, use the
// schema.org context, carry a BreadcrumbList, and give each page type the
// node it needs (BlogPosting on posts, WebSite and Person on the home page,
// CollectionPage or ImageGallery on lists and albums). An image of this site
// that a node names must be a file in the export. Property names and value
// types are checked at type-check time through schema-dts
// (libs/structuredData.ts).
//
// Usage: node scripts/check-structured-data.mjs [outDir]
import fs from 'node:fs'
import path from 'node:path'

const outDir = path.resolve(process.argv[2] ?? 'out')
const SITE_ORIGINS = ['https://www.llun.me', 'https://llun.me']

const walk = (dir) =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name)
    return entry.isDirectory() ? walk(full) : [full]
  })

const REQUIRED = {
  BlogPosting: [
    'headline',
    'description',
    'datePublished',
    'dateModified',
    'author',
    'image',
    'mainEntityOfPage',
    'keywords',
    'inLanguage'
  ],
  Person: ['name', 'url', 'image', 'sameAs'],
  WebSite: ['name', 'url'],
  BreadcrumbList: ['itemListElement'],
  CollectionPage: ['name', 'description', 'url'],
  ImageGallery: ['name', 'description', 'url']
}

// The images a node names: each a plain URL or an ImageObject
const imageUrls = (node) =>
  [node.image, node.primaryImageOfPage]
    .flat()
    .flatMap((image) =>
      typeof image === 'string' ? [image] : [image?.url, image?.contentUrl]
    )
    .filter(Boolean)

// False for an image on another host, which is not ours to check
const isMissing = (image) => {
  const url = new URL(image, SITE_ORIGINS[0])
  if (!SITE_ORIGINS.includes(url.origin)) return false
  const target = path.join(outDir, decodeURIComponent(url.pathname))
  return !(
    target.startsWith(outDir) &&
    fs.existsSync(target) &&
    fs.statSync(target).isFile()
  )
}

const expectedTypes = (pagePath) => {
  if (pagePath === '/') return ['WebSite', 'Person']
  if (/^\/posts\/.+/.test(pagePath)) return ['BlogPosting']
  return [['CollectionPage', 'ImageGallery']]
}

const problems = []
let images = 0
// BlogPosting nodes by @id, to check that translations and originals name
// each other
const postings = new Map()
// hreflang sets by page path
const hreflangs = new Map()
const HREFLANG =
  /<link\b(?=[^>]*\brel="alternate")(?=[^>]*\bhrefLang="([^"]+)")(?=[^>]*\bhref="([^"]+)")[^>]*>/gi
const HTML_LANG = /<html\b[^>]*\blang="([^"]+)"/i
const sitePath = (url) =>
  new URL(url, SITE_ORIGINS[0]).pathname.replace(/\/$/, '') || '/'
const pages = walk(outDir).filter(
  (file) =>
    file.endsWith('index.html') &&
    !file.includes(`${path.sep}_not-found${path.sep}`) &&
    !file.includes(`${path.sep}404${path.sep}`)
)
for (const file of pages) {
  const pagePath =
    '/' +
    path
      .relative(outDir, path.dirname(file))
      .split(path.sep)
      .filter(Boolean)
      .join('/')
  const html = fs.readFileSync(file, 'utf8')
  const head = html.slice(0, html.indexOf('</head>') + 1 || undefined)
  const links = [...head.matchAll(HREFLANG)].map(([, lang, href]) => [
    lang,
    sitePath(href)
  ])
  if (links.length > 0) {
    if (/<meta name="robots" content="noindex/i.test(head)) {
      problems.push(`${pagePath}: noindex page has hreflang links`)
    }
    // The page's own hreflang code is its <html lang>; search engines flag a
    // page that declares two languages
    const htmlLang = HTML_LANG.exec(html)?.[1]
    for (const [lang, target] of links) {
      if (lang !== 'x-default' && target === pagePath && lang !== htmlLang) {
        problems.push(
          `${pagePath}: html lang ${htmlLang ?? '(none)'} differs from its hreflang ${lang}`
        )
      }
    }
    hreflangs.set(pagePath, new Map(links))
  }
  const blocks = [
    ...html.matchAll(
      /<script type="application\/ld\+json">([\s\S]*?)<\/script>/g
    )
  ].map((match) => match[1])
  if (blocks.length === 0) {
    problems.push(`${pagePath}: no JSON-LD`)
    continue
  }
  const nodes = []
  for (const block of blocks) {
    try {
      const data = JSON.parse(block)
      if (data['@context'] !== 'https://schema.org') {
        problems.push(`${pagePath}: @context is not https://schema.org`)
      }
      nodes.push(...(data['@graph'] ?? [data]))
    } catch (error) {
      problems.push(`${pagePath}: JSON-LD does not parse (${error.message})`)
    }
  }
  const types = new Set(nodes.map((node) => node['@type']))
  for (const expected of ['BreadcrumbList', ...expectedTypes(pagePath)]) {
    const options = Array.isArray(expected) ? expected : [expected]
    if (!options.some((type) => types.has(type))) {
      problems.push(`${pagePath}: no ${options.join(' or ')}`)
    }
  }
  for (const node of nodes) {
    if (node['@type'] === 'BlogPosting' && node['@id']) {
      postings.set(node['@id'], { node, pagePath })
    }
    for (const property of REQUIRED[node['@type']] ?? []) {
      const value = node[property]
      if (
        value === undefined ||
        value === null ||
        value === '' ||
        (Array.isArray(value) && value.length === 0 && property !== 'keywords')
      ) {
        problems.push(`${pagePath}: ${node['@type']} has no ${property}`)
      }
    }
    for (const image of new Set(imageUrls(node))) {
      images++
      try {
        if (isMissing(image)) {
          problems.push(
            `${pagePath}: ${node['@type']} image ${image} is not in the export`
          )
        }
      } catch {
        problems.push(`${pagePath}: ${node['@type']} image ${image} is invalid`)
      }
    }
  }
}

// Every page in an hreflang set names itself, an x-default, and the same set
// as each page it links to
const describe = (set) =>
  JSON.stringify([...set].sort(([a], [b]) => a.localeCompare(b)))
for (const [pagePath, set] of hreflangs) {
  if (![...set.values()].includes(pagePath)) {
    problems.push(`${pagePath}: hreflang links do not include the page itself`)
  }
  if (!set.has('x-default')) {
    problems.push(`${pagePath}: hreflang links have no x-default`)
  }
  for (const [lang, target] of set) {
    if (lang === 'x-default' || target === pagePath) continue
    const back = hreflangs.get(target)
    if (!back) {
      problems.push(
        `${pagePath}: hreflang ${lang} ${target} has no hreflang links back`
      )
    } else if (describe(back) !== describe(set)) {
      problems.push(
        `${pagePath}: hreflang ${lang} ${target} lists a different set`
      )
    }
  }
}

// A translation names its original (translationOfWork), and an original
// names each translation in search (workTranslation), which must name it back
const idOf = (reference) =>
  typeof reference === 'string' ? reference : reference?.['@id']
for (const [id, { node, pagePath }] of postings) {
  const original = idOf(node.translationOfWork)
  if (node.translationOfWork && !postings.has(original)) {
    problems.push(`${pagePath}: translationOfWork ${original} is not a post`)
  }
  for (const reference of [node.workTranslation ?? []].flat()) {
    const translation = postings.get(idOf(reference))
    if (!translation) {
      problems.push(
        `${pagePath}: workTranslation ${idOf(reference)} is not a post`
      )
    } else if (idOf(translation.node.translationOfWork) !== id) {
      problems.push(
        `${pagePath}: ${translation.pagePath} does not name this post as its original`
      )
    }
  }
}

// Posts and the home page always name an image, so none at all means the
// JSON-LD changed shape and the image check has gone blind
if (images === 0) problems.push('no image found in any JSON-LD')

if (problems.length > 0) {
  console.error(`check-structured-data: ${problems.length} problem(s) found`)
  for (const problem of problems) console.error(`  ${problem}`)
  process.exit(1)
}
console.log(
  `check-structured-data: JSON-LD on ${pages.length} pages and its ${images} images are fine`
)
