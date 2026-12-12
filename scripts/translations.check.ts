// Self-check for the translation check, on posts made here so it does not
// depend on what contents/posts holds: tsx scripts/translations.check.ts
// (runs before the real check in `yarn check-translations`)
import assert from 'assert'
import fs from 'fs'
import os from 'os'
import path from 'path'

import { findTranslationProblems } from './translations'
import { getAllPosts, getPostVersion, versionFor } from '../libs/blog'

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'translations-'))

const write = (file: string, frontMatter: string, body = 'Body') => {
  const full = path.join(root, file)
  fs.mkdirSync(path.dirname(full), { recursive: true })
  fs.writeFileSync(full, `---\n${frontMatter}\n---\n\n${body}\n`)
}

const original = (dir: string, lang = 'th') =>
  write(
    `${dir}/index.md`,
    `title: Original\nlang: ${lang}\ndescription: d\ndate: 2025-01-01T00:00:00+01:00`
  )

// Usable: a Thai original with an English translation, also in a category
original('2025-01-01-good')
write(
  '2025-01-01-good/index.en.md',
  'title: Good\ndescription: d\ntranslated: 2025-02-01\ntranslator: machine'
)
original('dev/2025-01-02-good')
write('dev/2025-01-02-good/index.en.md', 'title: Good\ndescription: d')
// A post with no translation is never looked at
write('2025-01-03-plain/index.md', 'title: Plain\ndescription: d')
assert.deepStrictEqual(findTranslationProblems(root), [])

const problemsFor = (dir: string) =>
  findTranslationProblems(root).filter((problem) => problem.startsWith(dir))

const expectProblem = (dir: string, pattern: RegExp) => {
  const problems = problemsFor(dir)
  assert.ok(
    problems.some((problem) => pattern.test(problem)),
    `${dir}: expected ${pattern}, got ${JSON.stringify(problems)}`
  )
}

write('2025-02-01-orphan/index.en.md', 'title: Orphan\ndescription: d')
expectProblem('2025-02-01-orphan', /without an index\.md original/)

original('2025-02-02-same', 'en')
write('2025-02-02-same/index.en.md', 'title: Same\ndescription: d')
expectProblem('2025-02-02-same', /same language as the original/)

original('2025-02-03-unknown')
write('2025-02-03-unknown/index.ja.md', 'title: Unknown\ndescription: d')
expectProblem('2025-02-03-unknown', /unknown language "ja"/)

original('2025-02-04-inherited')
write(
  '2025-02-04-inherited/index.en.md',
  'title: T\ndescription: d\ndate: 2025-01-01\ntags:\n  - a'
)
expectProblem('2025-02-04-inherited', /date comes from index\.md/)
expectProblem('2025-02-04-inherited', /tags comes from index\.md/)

original('2025-02-05-fields')
write(
  '2025-02-05-fields/index.en.md',
  'description: 1\nlang: th\ntranslated: soon\ntranslator: robot'
)
original('2025-02-08-source')
write(
  '2025-02-08-source/index.en.md',
  'title: T\ndescription: d\ntranslator: author\ntranslatedWith: DeepL'
)
expectProblem('2025-02-08-source', /translator author with translatedWith/)
original('2025-02-09-empty-source')
write(
  '2025-02-09-empty-source/index.en.md',
  "title: T\ndescription: d\ntranslatedWith: ''"
)
expectProblem('2025-02-09-empty-source', /translatedWith must name/)

for (const pattern of [
  /needs a title/,
  /needs a description/,
  /lang "th" is not "en"/,
  /translated is not a date/,
  /translator must be/
]) {
  expectProblem('2025-02-05-fields', pattern)
}

write('2025-02-06-nolang/index.md', 'title: No lang\ndescription: d')
write('2025-02-06-nolang/index.en.md', 'title: T\ndescription: d')
expectProblem('2025-02-06-nolang', /lang must be one of/)

fs.mkdirSync(path.join(root, '2025-02-07-folder', 'th'), { recursive: true })
original('2025-02-07-folder/th')
expectProblem('2025-02-07-folder/th', /clashes with translation URLs/)

// The loader, on a contents/posts of its own: the blog reads posts from the
// working directory
const site = fs.mkdtempSync(path.join(os.tmpdir(), 'translations-site-'))
const post = (file: string, frontMatter: string, body = 'Body') => {
  const full = path.join(site, 'contents', 'posts', file)
  fs.mkdirSync(path.dirname(full), { recursive: true })
  fs.writeFileSync(full, `---\n${frontMatter}\n---\n\n${body}\n`)
}
post(
  'dev/2025-01-01-a/index.md',
  'title: ต้นฉบับ\nlang: th\ndescription: d\ndate: 2025-01-01T00:00:00+01:00\nupdated: 2025-03-01T00:00:00+01:00\nimage: cover.jpg\ntags:\n  - x',
  'เนื้อหา ![รูป](photo.jpg)'
)
post(
  'dev/2025-01-01-a/index.en.md',
  "title: Original\ndescription: In English\ntranslated: '2025-02-01'",
  'Body ![Photo](photo.jpg)'
)
post(
  'dev/2025-01-01-a/index.nl.md',
  'title: Origineel\ndescription: In het Nederlands\ntranslatedWith: DeepL',
  'Tekst'
)
post(
  '2025-01-02-b/index.md',
  'title: B\nlang: en\ndescription: d\ndate: 2025-01-02T00:00:00+01:00'
)
post(
  '2025-01-02-b/index.th.md',
  'title: บี\ndescription: d\ntranslatedWith: DeepL'
)
const cwd = process.cwd()
process.chdir(site)
try {
  const a = getAllPosts().find((item) => item.file.id === 'dev/2025-01-01-a')
  assert.ok(a, 'the original is listed')
  assert.equal(getAllPosts().length, 2, 'translations are not listed as posts')
  assert.deepStrictEqual(
    a.versions.map((version) => [version.lang, version.path, version.indexed]),
    [
      ['th', '/posts/dev/2025-01-01-a/', true],
      ['en', '/posts/dev/2025-01-01-a/en/', true],
      ['nl', '/posts/dev/2025-01-01-a/nl/', false]
    ]
  )
  assert.equal(a.translation, null)

  const en = getPostVersion(['dev', '2025-01-01-a', 'en'], true)
  assert.ok(en?.translation, 'the translation is found by its route')
  assert.equal(en.lang, 'en')
  assert.equal(en.path, '/posts/dev/2025-01-01-a/en/')
  assert.equal(en.properties.title, 'Original')
  assert.equal(en.properties.date, a.properties.date, 'date from the original')
  assert.deepStrictEqual(en.properties.tags, ['x'], 'tags from the original')
  assert.equal(en.properties.image, 'cover.jpg', 'cover from the original')
  assert.equal(en.file.category, 'dev')
  assert.equal(en.translation.originalPath, '/posts/dev/2025-01-01-a/')
  assert.equal(en.translation.stale, true, 'updated after it was translated')
  assert.match(
    en.content ?? '',
    /\/posts\/dev\/2025-01-01-a\/photo\.jpg/,
    "images resolve against the original's folder"
  )
  assert.equal(versionFor(a, 'en').path, '/posts/dev/2025-01-01-a/en/')
  assert.equal(versionFor(a).path, '/posts/dev/2025-01-01-a/')
  const nl = getPostVersion(['dev', '2025-01-01-a', 'nl'])
  assert.equal(nl?.lang, 'nl')
  assert.equal(nl?.translation?.source, 'DeepL')

  const b = getAllPosts().find((item) => item.file.id === '2025-01-02-b')
  assert.ok(b)
  assert.equal(
    b.versions[1].indexed,
    false,
    'a machine translation is out of search'
  )
  assert.equal(
    versionFor(b, 'th').path,
    '/posts/2025-01-02-b/',
    'lists skip it'
  )
  const th = getPostVersion(['2025-01-02-b', 'th'])
  assert.equal(
    th?.translation?.translator,
    'machine',
    'a named source is machine'
  )
  assert.equal(th?.translation?.source, 'DeepL')
  assert.equal(en.translation.source, null)
  assert.equal(en.translation.translator, 'author')
  assert.equal(th?.translation?.stale, false, 'no dates, never stale')
  assert.equal(
    getPostVersion(['2025-01-02-b', 'en']),
    null,
    "the original's own language"
  )
} finally {
  process.chdir(cwd)
  fs.rmSync(site, { recursive: true, force: true })
}

fs.rmSync(root, { recursive: true, force: true })
console.log(
  'translations.check: the translation check catches every case and the loader merges translations'
)
