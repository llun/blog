#!/usr/bin/env -S tsx
// Translated posts: index.<lang>.md next to a post's index.md.
//
//   tsx scripts/translations.ts --check   fail on a translation the blog
//                                         would drop or mis-link (yarn export)
//   tsx scripts/translations.ts           list every translation and whether
//                                         its original changed after it
//
// The post loader (libs/blog.ts) skips a file it cannot use without a word,
// so mistakes are caught here instead.
import { execFileSync } from 'child_process'
import fs from 'fs'
import path from 'path'
import { pathToFileURL } from 'url'
import { DateTime } from 'luxon'

import { TRANSLATION_FILE, readFrontMatter } from '../libs/blog'
import { LANGUAGE_CODES, isLang, isTranslator } from '../libs/i18n'

// Inherited from the original; a translation that sets them would disagree
// with the lists, tags and ride pages, which only read the original
const INHERITED = ['date', 'updated', 'tags', 'image']

// yaml keeps dates as strings, so a date is an ISO string
const isDate = (value: unknown) =>
  typeof value === 'string' && DateTime.fromISO(value).isValid

/** Every folder under `root`, with the files directly in it */
const walk = (root: string): { dir: string; files: string[] }[] => {
  const entries = fs.readdirSync(root, { withFileTypes: true })
  return [
    {
      dir: root,
      files: entries.filter((entry) => entry.isFile()).map((e) => e.name)
    },
    ...entries
      .filter((entry) => entry.isDirectory())
      .flatMap((entry) => walk(path.join(root, entry.name)))
  ]
}

/**
 * Problems with the translations under `root` (contents/posts), as
 * "<file>: <problem>" lines; empty when every translation is usable.
 */
export const findTranslationProblems = (root: string) => {
  const problems: string[] = []
  for (const { dir, files } of walk(root)) {
    const name = path.relative(root, dir) || '.'
    // /posts/<id>/th/ is a translation, so no folder may be named like one
    if (dir !== root && isLang(path.basename(dir))) {
      problems.push(
        `${name}: a folder named after a language code clashes with translation URLs`
      )
    }
    const translations = files.filter((file) => TRANSLATION_FILE.test(file))
    if (translations.length === 0) continue
    if (!files.includes('index.md')) {
      problems.push(`${name}: translations without an index.md original`)
      continue
    }
    let originalLang: unknown
    try {
      originalLang = readFrontMatter(path.join(dir, 'index.md')).properties.lang
    } catch (error) {
      problems.push(`${name}/index.md: front matter does not parse (${error})`)
      continue
    }
    if (!isLang(originalLang)) {
      problems.push(
        `${name}/index.md: has translations, so lang must be one of ${LANGUAGE_CODES.join(', ')}`
      )
    }
    for (const file of translations) {
      const where = `${name}/${file}`
      const lang = TRANSLATION_FILE.exec(file)?.[1]
      if (!isLang(lang)) {
        problems.push(
          `${where}: unknown language "${lang}" (use ${LANGUAGE_CODES.join(', ')})`
        )
        continue
      }
      if (lang === originalLang) {
        problems.push(`${where}: same language as the original index.md`)
      }
      let properties: Record<string, unknown>
      try {
        properties = readFrontMatter(path.join(dir, file)).properties
      } catch (error) {
        problems.push(`${where}: front matter does not parse (${error})`)
        continue
      }
      if (typeof properties.title !== 'string' || !properties.title.trim()) {
        problems.push(`${where}: needs a title`)
      }
      if (typeof properties.description !== 'string') {
        problems.push(`${where}: needs a description`)
      }
      if (properties.lang !== undefined && properties.lang !== lang) {
        problems.push(`${where}: lang "${properties.lang}" is not "${lang}"`)
      }
      for (const key of INHERITED) {
        if (properties[key] !== undefined) {
          problems.push(`${where}: ${key} comes from index.md, remove it here`)
        }
      }
      if (
        properties.translated !== undefined &&
        !isDate(properties.translated)
      ) {
        problems.push(`${where}: translated is not a date`)
      }
      if (
        properties.translatedWith !== undefined &&
        (typeof properties.translatedWith !== 'string' ||
          !properties.translatedWith.trim())
      ) {
        problems.push(`${where}: translatedWith must name the AI or service`)
      }
      if (
        properties.translator === 'author' &&
        properties.translatedWith !== undefined
      ) {
        problems.push(
          `${where}: translator author with translatedWith; use machine or machine-reviewed`
        )
      }
      if (
        properties.translator !== undefined &&
        !isTranslator(properties.translator)
      ) {
        problems.push(
          `${where}: translator must be author, machine or machine-reviewed`
        )
      }
    }
  }
  return problems
}

const lastCommit = (file: string) => {
  try {
    const out = execFileSync('git', ['log', '-1', '--format=%cI', '--', file], {
      encoding: 'utf8'
    }).trim()
    return out ? DateTime.fromISO(out) : null
  } catch {
    return null
  }
}

/** One line per translation: current, or behind its original */
const printStatus = (root: string) => {
  let count = 0
  for (const { dir, files } of walk(root)) {
    for (const file of files.filter((item) => TRANSLATION_FILE.test(item))) {
      count++
      const name = path.relative(root, path.join(dir, file))
      const original = lastCommit(path.join(dir, 'index.md'))
      const translation = lastCommit(path.join(dir, file))
      const behind =
        original && translation && original.toMillis() > translation.toMillis()
      console.log(
        behind
          ? `behind   ${name} (index.md changed ${original.toISODate()}; set updated: on it if readers should be told)`
          : `current  ${name}`
      )
    }
  }
  if (count === 0) console.log('No translations yet')
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const root = path.join(process.cwd(), 'contents', 'posts')
  if (process.argv.includes('--check')) {
    const problems = findTranslationProblems(root)
    if (problems.length > 0) {
      console.error(`check-translations: ${problems.length} problem(s) found`)
      for (const problem of problems) console.error(`  ${problem}`)
      process.exit(1)
    }
    console.log('check-translations: every translation is usable')
  } else {
    printStatus(root)
  }
}
