#!/usr/bin/env node
// Removes React and the Next.js router from exported pages that don't need
// them. Next.js has no setting for this: every App Router page ships React,
// the router and a second copy of the page as RSC data, even when nothing on
// it runs in the browser. Posts, lists and indexes only have the theme menu
// (plain markup and the inline theme script) and the header links, so the
// exported HTML is already complete without any of it.
//
// A page keeps React when its route uses any client component outside
// ALLOWED, read from Next's own client reference manifests, so a new client
// component keeps working until it is added here on purpose.
//
// Usage: node scripts/static-pages.mjs [out] [.next]   (--check only reports)
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'

const args = process.argv.slice(2)
const check = args.includes('--check')
const [outDir = 'out', nextDir = '.next'] = args.filter(
  (arg) => !arg.startsWith('--')
)

// Client modules a page may use and still lose React: Next.js internals,
// lucide icons (plain SVG once rendered), the header links (their
// aria-current is already in the HTML) and the error boundaries (they only
// render on a runtime error)
const ALLOWED = [
  /^\[project\]\/node_modules\/next\//,
  /^\[project\]\/node_modules\/lucide-react\//,
  /^\[project\]\/components\/NavLink\.tsx/,
  /^\[project\]\/app\/\([a-z]+\)\/error\.tsx/
]

const readJson = (file) =>
  JSON.parse(fs.readFileSync(path.join(nextDir, file), 'utf8'))

// Client modules of one app route, e.g. /(noheader)/posts/[...segment]/page
const clientModules = (appPath) => {
  const file = path.join(
    nextDir,
    'server',
    'app',
    `${appPath}_client-reference-manifest.js`
  )
  if (!fs.existsSync(file)) return null
  const context = { globalThis: {} }
  context.self = context.globalThis
  vm.runInNewContext(fs.readFileSync(file, 'utf8'), context)
  const manifests = context.globalThis.__RSC_MANIFEST ?? {}
  const modules = new Set()
  for (const manifest of Object.values(manifests)) {
    for (const key of Object.keys(manifest.clientModules ?? {})) {
      modules.add(key.replace(/ <.*$/, ''))
    }
  }
  return [...modules]
}

// Route (e.g. /posts/[...segment]) -> whether its pages can lose React
const appPaths = readJson('app-path-routes-manifest.json')
const routeIsStatic = new Map()
for (const [appPath, route] of Object.entries(appPaths)) {
  if (!appPath.endsWith('/page')) continue
  const modules = clientModules(appPath)
  const blocking = modules
    ? modules.filter((name) => !ALLOWED.some((rule) => rule.test(name)))
    : ['(no client reference manifest)']
  routeIsStatic.set(route, blocking.length === 0)
  if (blocking.length) {
    console.log(`static-pages: ${route} keeps React for ${blocking.length} client modules, e.g. ${blocking[0]}`)
  }
}

// The exported HTML file of a prerendered path, with trailingSlash
const htmlFile = (pagePath) => {
  if (pagePath === '/') return path.join(outDir, 'index.html')
  if (pagePath === '/_not-found') return path.join(outDir, '404.html')
  return path.join(outDir, pagePath, 'index.html')
}

const NEXT_SCRIPTS = [
  // Runtime chunks, the polyfill and their preloads
  /<script\b[^>]*\bsrc="\/_next\/[^"]*"[^>]*><\/script>/g,
  /<link\b[^>]*\bhref="\/_next\/[^"]*\.js"[^>]*\/?>/g,
  // Turbopack chunk list and the inline RSC payload
  /<script id="_R_">[\s\S]*?<\/script>/g,
  /<script>\(?self\.__next_f[\s\S]*?<\/script>/g
]

// Hovering or pressing a link fetches that page ahead, as Next.js prefetching
// did, in browsers that support speculation rules
const SPECULATION_RULES = `<script type="speculationrules">${JSON.stringify({
  prefetch: [{ where: { href_matches: '/*' }, eagerness: 'moderate' }]
})}</script>`

const { routes } = readJson('prerender-manifest.json')
let stripped = 0
let kept = 0
let saved = 0
const problems = []
for (const [pagePath, { srcRoute }] of Object.entries(routes)) {
  const file = htmlFile(pagePath)
  if (!fs.existsSync(file)) continue
  if (!routeIsStatic.get(srcRoute ?? pagePath)) {
    kept += 1
    continue
  }
  const html = fs.readFileSync(file, 'utf8')
  let next = html
  for (const pattern of NEXT_SCRIPTS) next = next.replace(pattern, '')
  if (next === html) continue
  if (/\/_next\/[^"]*\.js|__next_f/.test(next)) {
    problems.push(`${file}: Next.js scripts left after stripping`)
    continue
  }
  next = next.replace('</body>', `${SPECULATION_RULES}</body>`)
  saved += html.length - next.length
  stripped += 1
  if (!check) fs.writeFileSync(file, next)
}

console.log(
  `static-pages: ${stripped} pages without React (${Math.round(saved / 1024)} KB less HTML), ${kept} keep it`
)
if (problems.length) {
  console.error(problems.join('\n'))
  process.exit(1)
}
