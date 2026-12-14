#!/usr/bin/env node
// Every exported page sets its theme before the first paint with the inline
// script in <head> (components/themeScript.ts), which is the function's source
// text as the build compiled it. Fails the export when a page has no such
// script, more than one, or one outside <head>; when the script doesn't run on
// its own (it is run here with a stand-in for the browser, for each saved
// choice and system theme, and must set the matching class, color-scheme and
// data-theme-choice on <html> and listen for the menu); or when an album page
// lacks the photo script (components/photoScript.ts) that shows its photos
// before React starts. Next's own 404 page, which uses none of the site's
// layouts, is left out.
//
// Usage: node scripts/check-theme.mjs [outDir]
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'

const outDir = path.resolve(process.argv[2] ?? 'out')

const walk = (dir) =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name)
    return entry.isDirectory() ? walk(full) : [full]
  })

// The stand-in: <html>, localStorage, matchMedia, MutationObserver and the
// listeners the script adds to the document and the window
const runScript = (source, { saved, systemDark }) => {
  const classes = new Set()
  const attributes = new Map()
  const listeners = new Set()
  const root = {
    classList: {
      add: (...names) => names.forEach((name) => classes.add(name)),
      remove: (...names) => names.forEach((name) => classes.delete(name)),
      contains: (name) => classes.has(name)
    },
    style: {},
    getAttribute: (name) => attributes.get(name) ?? null,
    setAttribute: (name, value) => attributes.set(name, String(value)),
    hasAttribute: (name) => attributes.has(name)
  }
  const context = {
    document: {
      documentElement: root,
      addEventListener: (type) => listeners.add(`document ${type}`)
    },
    localStorage: {
      getItem: (key) => (key === 'theme' ? saved : null),
      setItem: () => {}
    },
    matchMedia: () => ({ matches: systemDark, addEventListener: () => {} }),
    MutationObserver: class {
      observe() {}
    },
    Node: class {},
    addEventListener: (type) => listeners.add(`window ${type}`)
  }
  vm.runInNewContext(source, context, { timeout: 1000 })
  return {
    classes: [...classes].sort().join(' '),
    colorScheme: root.style.colorScheme,
    choice: attributes.get('data-theme-choice'),
    listeners
  }
}

const CASES = [
  { saved: 'dark', systemDark: false, theme: 'dark', choice: 'dark' },
  { saved: 'light', systemDark: true, theme: 'light', choice: 'light' },
  { saved: 'system', systemDark: true, theme: 'dark', choice: 'system' },
  { saved: null, systemDark: false, theme: 'light', choice: 'system' }
]
const MENU_LISTENERS = ['document click', 'document keydown', 'window storage']

// Problems with one script's source, run once however many pages carry it
const scriptProblems = new Map()
const checkScript = (source) => {
  if (scriptProblems.has(source)) return scriptProblems.get(source)
  const problems = []
  let photoScript = false
  for (const { saved, systemDark, theme, choice } of CASES) {
    const name = `saved ${saved ?? 'nothing'}, system ${systemDark ? 'dark' : 'light'}`
    let result
    try {
      result = runScript(source, { saved, systemDark })
    } catch (error) {
      problems.push(`the theme script throws (${error.message})`)
      break
    }
    if (
      result.classes !== theme ||
      result.colorScheme !== theme ||
      result.choice !== choice
    ) {
      problems.push(
        `${name}: the theme script set class "${result.classes}", color-scheme ${result.colorScheme} and data-theme-choice ${result.choice}, expected ${theme}, ${theme} and ${choice}`
      )
    }
    const missing = MENU_LISTENERS.filter((type) => !result.listeners.has(type))
    if (missing.length > 0) {
      problems.push(`the theme script doesn't listen for ${missing.join(', ')}`)
    }
    photoScript = result.listeners.has('document load')
  }
  const checked = { problems: [...new Set(problems)], photoScript }
  scriptProblems.set(source, checked)
  return checked
}

const problems = []
let pages = 0
let builtIn = 0
for (const file of walk(outDir).filter((file) => file.endsWith('.html'))) {
  const page = `/${path.relative(outDir, file)}`
  const html = fs.readFileSync(file, 'utf8')
  // Next's own 404 page (404.html, _not-found) uses none of the site's
  // layouts, so it has never had the theme
  if (html.includes('class="next-error-h1"')) {
    builtIn++
    continue
  }
  pages++
  const headEnd = html.indexOf('</head>')
  // The page data (self.__next_f) repeats the script's text as a string
  const scripts = [
    ...html.matchAll(/<script(?![^>]*\ssrc=)[^>]*>([\s\S]*?)<\/script>/g)
  ].filter(
    (match) =>
      match[1].includes('data-theme-choice') && !match[1].includes('__next_f')
  )
  if (scripts.length !== 1) {
    problems.push(
      `${page}: ${scripts.length} theme scripts, expected one in <head>`
    )
    continue
  }
  const [script] = scripts
  if (headEnd < 0 || script.index > headEnd) {
    problems.push(`${page}: the theme script is outside <head>`)
    continue
  }
  const checked = checkScript(script[1])
  problems.push(...checked.problems.map((problem) => `${page}: ${problem}`))
  if (/\sdata-photo-list="/.test(html) && !checked.photoScript) {
    problems.push(`${page}: an album page without the photo script`)
  }
}
if (pages === 0) problems.push('no exported page found')

if (problems.length > 0) {
  console.error(`check-theme: ${problems.length} problem(s) found`)
  for (const problem of problems.slice(0, 40)) console.error(`  ${problem}`)
  process.exit(1)
}
console.log(
  `check-theme: the theme script on ${pages} pages runs on its own and sets each saved theme (${builtIn} of Next's own 404 pages left out)`
)
