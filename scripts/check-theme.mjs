#!/usr/bin/env node
// Every exported page sets its theme before the first paint with the inline
// script in <head> (<script id="theme-script">, components/themeScript.ts),
// which is the function's source text as the build compiled it, and runs the
// theme menu (components/ThemeToggle.tsx) with it. Fails the export when a
// page has no such script, more than one, or one outside <head>; when its
// menu markup isn't what the script expects; when the script doesn't run on
// its own or doesn't do its job. The script runs here against a stand-in for
// the browser built from the page's menu markup: each saved choice and system
// theme on load, then the menu (open, choose, Escape, the backdrop, tabbing
// out), another tab's choice, a system change, Back from the back/forward
// cache, React clearing <html>'s attributes, and a choice that couldn't be
// saved. Album pages also need the photo script (components/photoScript.ts).
// Next's own 404 page, which uses none of the site's layouts, is left out.
//
// Usage: node scripts/check-theme.mjs [outDir]
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'

import { withoutElements } from './html.mjs'

const outDir = path.resolve(process.argv[2] ?? 'out')

const walk = (dir) =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name)
    return entry.isDirectory() ? walk(full) : [full]
  })

const attributesOf = (tag) =>
  Object.fromEntries(
    [...tag.matchAll(/\s([\w:-]+)(?:="([^"]*)")?/g)].map(([, name, value]) => [
      name,
      value ?? ''
    ])
  )

// A stand-in element with the DOM the script uses. Selectors are [attribute]
// or a comma list of them.
class FakeElement {
  constructor(attributes = {}, children = []) {
    const { class: className = '', hidden, ...rest } = attributes
    this.attributes = new Map(Object.entries(rest))
    this.hidden = hidden !== undefined
    this.style = {}
    this.onclick = null
    this.children = children
    for (const child of children) child.parent = this
    const classes = new Set(className.split(/\s+/).filter(Boolean))
    this.classes = classes
    this.classList = {
      add: (...names) => names.forEach((name) => classes.add(name)),
      remove: (...names) => names.forEach((name) => classes.delete(name)),
      contains: (name) => classes.has(name),
      toggle: (name, force) => {
        const on = force ?? !classes.has(name)
        if (on) classes.add(name)
        else classes.delete(name)
        return on
      }
    }
  }
  getAttribute(name) {
    return this.attributes.get(name) ?? null
  }
  setAttribute(name, value) {
    this.attributes.set(name, String(value))
  }
  hasAttribute(name) {
    return this.attributes.has(name)
  }
  matches(selector) {
    return selector.split(',').some((part) => {
      const name = /^\[([\w-]+)\]$/.exec(part.trim())?.[1]
      if (!name) throw new Error(`the stand-in can't match ${part}`)
      return this.attributes.has(name)
    })
  }
  closest(selector) {
    for (let element = this; element; element = element.parent) {
      if (element.matches(selector)) return element
    }
    return null
  }
  descendants() {
    return this.children.flatMap((child) => [child, ...child.descendants()])
  }
  querySelectorAll(selector) {
    return this.descendants().filter((element) => element.matches(selector))
  }
  querySelector(selector) {
    return this.querySelectorAll(selector)[0] ?? null
  }
  contains(node) {
    return node === this || this.descendants().includes(node)
  }
  focus(options) {
    this.focusedWith = options
  }
}

// The menu's markup from a page, checked against what the script expects
const readMenu = (html) => {
  const body = withoutElements(html.slice(html.indexOf('<body')), ['script'])
  const tags = (name) =>
    [...body.matchAll(new RegExp(`<\\w+\\b[^>]*\\s${name}\\b[^>]*>`, 'g'))].map(
      ([tag]) => attributesOf(tag)
    )
  const [toggles, triggers, panels, options] = [
    'data-theme-toggle',
    'data-theme-trigger',
    'data-theme-panel',
    'data-theme-option'
  ].map(tags)
  const values = options.map((option) => option['data-theme-option'])
  const problems = []
  if (toggles.length !== 1) {
    problems.push(`${toggles.length} theme menus, expected one`)
  }
  if (triggers.length !== 1 || triggers[0]['aria-expanded'] !== 'false') {
    problems.push('the theme menu needs one button, aria-expanded="false"')
  }
  if (
    panels.length !== 2 ||
    panels.some((panel) => panel.hidden === undefined) ||
    panels.filter((panel) => 'data-theme-backdrop' in panel).length !== 1
  ) {
    problems.push('the theme menu needs two hidden panels, one the backdrop')
  }
  if (values.join() !== 'light,dark,system') {
    problems.push(
      `the theme menu offers ${values.join(', ') || 'nothing'}, expected light, dark, system`
    )
  }
  if (problems.length > 0) return { problems }
  const backdrop = panels.find((panel) => 'data-theme-backdrop' in panel)
  const content = panels.find((panel) => !('data-theme-backdrop' in panel))
  return {
    problems,
    key: JSON.stringify([toggles, triggers, panels, options]),
    build: () => {
      const icon = new FakeElement({ class: 'theme-icon' })
      const t = {
        icon,
        trigger: new FakeElement(triggers[0], [icon]),
        backdrop: new FakeElement(backdrop),
        options: options.map((option) => new FakeElement(option))
      }
      t.content = new FakeElement(content, [
        new FakeElement({ role: 'group' }, t.options)
      ])
      t.toggle = new FakeElement(toggles[0], [t.trigger, t.backdrop, t.content])
      t.outside = new FakeElement({ href: '/' })
      return t
    }
  }
}

// The browser around the script: <html>, localStorage, matchMedia, the
// MutationObserver and the listeners it adds
const start = (source, menu, { saved = null, systemDark = false } = {}) => {
  const storage = new Map(saved === null ? [] : [['theme', saved]])
  const world = {
    storage,
    saveFails: false,
    root: new FakeElement({ lang: 'en' }),
    media: { matches: systemDark },
    listeners: [],
    menu: menu.build()
  }
  world.media.addEventListener = (type, listener) => {
    if (type === 'change') world.mediaChange = listener
  }
  const listen = (target) => (type, listener, options) =>
    world.listeners.push({
      target,
      type,
      listener,
      capture: options === true || options?.capture === true
    })
  const context = {
    document: {
      documentElement: world.root,
      addEventListener: listen('document')
    },
    localStorage: {
      getItem: (key) => storage.get(key) ?? null,
      setItem: (key, value) => {
        if (world.saveFails) throw new Error('QuotaExceededError')
        storage.set(key, String(value))
      }
    },
    matchMedia: () => world.media,
    MutationObserver: class {
      constructor(callback) {
        world.observer = callback
      }
      observe() {}
    },
    Node: FakeElement,
    addEventListener: listen('window')
  }
  vm.runInNewContext(source, context, { timeout: 1000 })
  world.fire = (type, event) => {
    for (const { type: listened, listener } of world.listeners) {
      if (listened === type) listener(event)
    }
  }
  world.click = (target) => world.fire('click', { target })
  world.theme = () => [...world.root.classes].join(' ')
  world.choice = () => world.root.getAttribute('data-theme-choice')
  return world
}

const LOAD_CASES = [
  { saved: 'dark', systemDark: false, theme: 'dark', choice: 'dark' },
  { saved: 'light', systemDark: true, theme: 'light', choice: 'light' },
  { saved: 'system', systemDark: true, theme: 'dark', choice: 'system' },
  { saved: null, systemDark: false, theme: 'light', choice: 'system' }
]

// What the script does, run once for each script and menu markup
const checked = new Map()
const checkScript = (source, menu) => {
  const key = `${source}\n${menu.key}`
  if (checked.has(key)) return checked.get(key)
  const problems = []
  const result = { problems, photoScript: false }
  checked.set(key, result)
  const run = (step, test) => {
    try {
      const problem = test()
      if (problem) problems.push(`${step}: ${problem}`)
    } catch (error) {
      problems.push(`${step}: the theme script throws (${error.message})`)
    }
  }

  for (const { saved, systemDark, theme, choice } of LOAD_CASES) {
    const name = `saved ${saved ?? 'nothing'}, system ${systemDark ? 'dark' : 'light'}`
    run(name, () => {
      const world = start(source, menu, { saved, systemDark })
      const { colorScheme } = world.root.style
      if (
        world.theme() !== theme ||
        colorScheme !== theme ||
        world.choice() !== choice
      ) {
        return `the theme script set class "${world.theme()}", color-scheme ${colorScheme} and data-theme-choice ${world.choice()}, expected ${theme}, ${theme} and ${choice}`
      }
    })
  }
  if (problems.length > 0) return result

  const world = start(source, menu)
  result.photoScript = world.listeners.some(
    ({ target, type, capture }) =>
      target === 'document' && type === 'load' && capture
  )
  const missing = ['click', 'keydown', 'focusout'].filter(
    (type) =>
      !world.listeners.some(
        (listener) =>
          listener.target === 'window' &&
          listener.type === type &&
          listener.capture
      )
  )
  if (missing.length > 0) {
    problems.push(
      `the theme script doesn't listen for ${missing.join(', ')} in the capture phase on the window (React stops them while it hydrates)`
    )
  }
  const t = world.menu
  const isOpen = () => !t.content.hidden && !t.backdrop.hidden
  const isClosed = () => t.content.hidden && t.backdrop.hidden
  const pressed = () =>
    t.options
      .filter((option) => option.getAttribute('aria-pressed') === 'true')
      .map((option) => option.getAttribute('data-theme-option'))
      .join()

  run('opening the menu', () => {
    world.click(t.icon)
    if (!isOpen() || t.trigger.getAttribute('aria-expanded') !== 'true') {
      return "clicking the menu button doesn't open the menu"
    }
    if (pressed() !== 'system') {
      return `the open menu marks ${pressed() || 'nothing'}, expected system`
    }
    if (typeof t.backdrop.onclick !== 'function') {
      return 'the backdrop has no click handler of its own, so iOS Safari sends it no taps'
    }
  })
  run('choosing dark', () => {
    t.trigger.focusedWith = undefined
    world.click(t.options[1])
    const saved = world.storage.get('theme')
    if (
      world.theme() !== 'dark' ||
      world.choice() !== 'dark' ||
      saved !== 'dark'
    ) {
      return `the theme is "${world.theme()}" (${world.choice()}, saved ${saved}), expected dark`
    }
    if (!isClosed() || t.trigger.getAttribute('aria-expanded') !== 'false') {
      return 'the menu stays open'
    }
    if (t.trigger.focusedWith?.preventScroll !== true) {
      return "focus doesn't go back to the button without scrolling"
    }
  })
  run('Escape', () => {
    world.click(t.trigger)
    world.fire('keydown', { key: 'Escape' })
    if (!isClosed()) return "Escape doesn't close the menu"
  })
  run('the backdrop', () => {
    world.click(t.trigger)
    world.click(t.backdrop)
    if (!isClosed()) return "a click on the backdrop doesn't close the menu"
  })
  run('tabbing out', () => {
    world.click(t.trigger)
    world.fire('focusout', { relatedTarget: t.options[0] })
    if (!isOpen()) return 'moving focus within the menu closes it'
    world.fire('focusout', { relatedTarget: t.outside })
    if (!isClosed()) return "moving focus out of the menu doesn't close it"
  })
  run("another tab's choice", () => {
    world.click(t.trigger)
    world.storage.set('theme', 'light')
    world.fire('storage', { key: 'theme', newValue: 'light' })
    if (world.theme() !== 'light') {
      return `the theme is "${world.theme()}", expected light`
    }
    if (pressed() !== 'light') {
      return `the open menu marks ${pressed() || 'nothing'}, expected light`
    }
    world.fire('keydown', { key: 'Escape' })
  })
  run('a system theme change', () => {
    world.storage.delete('theme')
    world.fire('storage', { key: 'theme', newValue: null })
    world.media.matches = true
    world.mediaChange?.()
    if (world.theme() !== 'dark' || world.choice() !== 'system') {
      return `the theme is "${world.theme()}" (${world.choice()}), expected dark (system)`
    }
  })
  run('Back from the back/forward cache', () => {
    world.storage.set('theme', 'light')
    world.fire('pageshow', { persisted: true })
    if (world.theme() !== 'light') {
      return `the theme is "${world.theme()}", expected the saved light`
    }
  })
  run("React clearing <html>'s attributes", () => {
    world.root.classes.clear()
    world.root.attributes.clear()
    world.observer?.()
    if (world.theme() !== 'light' || world.choice() !== 'light') {
      return `the theme is "${world.theme()}" (${world.choice()}), expected light back`
    }
  })
  run("a choice that couldn't be saved", () => {
    const unsaved = start(source, menu)
    unsaved.saveFails = true
    unsaved.click(unsaved.menu.trigger)
    unsaved.click(unsaved.menu.options[1])
    unsaved.mediaChange?.()
    if (unsaved.theme() !== 'dark') {
      return `the theme is "${unsaved.theme()}" after a system change, expected the chosen dark`
    }
  })
  return result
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
  const scripts = [
    ...html.matchAll(
      /<script\b[^>]*\sid="theme-script"[^>]*>([\s\S]*?)<\/script>/g
    )
  ]
  if (scripts.length !== 1) {
    problems.push(
      `${page}: ${scripts.length} theme scripts, expected one in <head>`
    )
    continue
  }
  const [script] = scripts
  const headEnd = html.indexOf('</head>')
  if (headEnd < 0 || script.index > headEnd) {
    problems.push(`${page}: the theme script is outside <head>`)
    continue
  }
  const menu = readMenu(html)
  if (menu.problems.length > 0) {
    problems.push(...menu.problems.map((problem) => `${page}: ${problem}`))
    continue
  }
  const result = checkScript(script[1], menu)
  problems.push(...result.problems.map((problem) => `${page}: ${problem}`))
  if (/\sdata-photo-list="/.test(html) && !result.photoScript) {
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
  `check-theme: on ${pages} pages the theme script runs on its own, sets each saved theme and runs the menu (${builtIn} of Next's own 404 pages left out)`
)
