// Self-check for the translation check, on posts made here so it does not
// depend on what contents/posts holds: tsx scripts/translations.check.ts
// (runs before the real check in `yarn check-translations`)
import assert from 'assert'
import fs from 'fs'
import os from 'os'
import path from 'path'

import { findTranslationProblems } from './translations'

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

fs.rmSync(root, { recursive: true, force: true })
console.log('translations.check: the translation check catches every case')
