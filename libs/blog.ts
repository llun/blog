import { Feed } from 'feed'
import fs from 'fs'
import memoize from 'lodash/memoize.js'
import { DateTime } from 'luxon'
import path from 'path'
import yaml from 'yaml'

import { LANGUAGE_CODES, Lang, Translator, isLang, isTranslator } from './i18n'
import { getMarkdown } from './markdown'
import { firstMarkdownImage } from './seo'
import { getTextLang } from './utils'

interface PostProperties {
  title: string
  lang: string
  description: string
  date: string
  image?: string
  tags?: string[]
  // Set when a post is edited after it is published; feeds the modified dates
  // in metadata, JSON-LD and the sitemap
  updated?: string
  // Translations only (index.<lang>.md): the day the translation last matched
  // the original, and who wrote it
  translated?: string
  translator?: string
  // What made the translation (an AI model, a translation service), named
  // on the page so readers know the author did not write it
  translatedWith?: string
}

interface PostFile {
  id: string
  name: string
  category: string | null
}

/** One language version of a post, for the switch, hreflang and lists */
export interface PostVersion {
  lang: Lang
  title: string
  // Site path with its trailing slash: /posts/<id>/ or /posts/<id>/<lang>/
  path: string
  original: boolean
  translator: Translator | null
  // Shown to search engines (hreflang, sitemap); unreviewed machine
  // translations are not
  indexed: boolean
}

export interface TranslationState {
  originalLang: Lang
  originalPath: string
  translator: Translator
  // The `translatedWith` source, e.g. "Claude Opus 5.5" or "DeepL"
  source: string | null
  // The original's `updated` is later than this translation's `translated`
  stale: boolean
  originalUpdated: number
}

export interface Post {
  properties: PostProperties
  file: PostFile
  // Language of this version: the front matter `lang` of an original, the
  // file name of a translation
  lang: Lang
  // Site path of this version, with its trailing slash
  path: string
  // Every version of the post, the original first; one entry when the post
  // has no translation
  versions: PostVersion[]
  // Set on a translation, null on an original
  translation: TranslationState | null
  timestamp: number
  // properties.updated, or the publish time when the post was never edited
  modifiedTimestamp: number
  // First image in the body, a fallback social image when there is no `image`
  firstImage: { alt: string; src: string } | null
  content?: string
}

export interface Config {
  title: string
  description: string
  url: string
}

/**
 * Recursively reads all leaf directories (directories with no subdirectories) from a root path.
 * @param root - The root directory path to scan
 * @returns An array of leaf directory paths
 */
export function readAllLeafDirectories(root: string) {
  const posts = fs
    .readdirSync(root)
    .filter((name) => name !== '.DS_Store')
    .filter((name) => fs.statSync(path.join(root, name)).isDirectory())
  if (posts.length === 0) {
    return [root]
  }

  const paths: string[] = []
  for (const post of posts) {
    paths.push(...readAllLeafDirectories(path.join(root, post)))
  }

  return paths
}

const POSTS_ROOT = () => path.join(process.cwd(), 'contents', 'posts')

// index.th.md, index.en.md: a translation of the index.md beside it
export const TRANSLATION_FILE = /^index\.([^.]+)\.md$/

export const readFrontMatter = (file: string) => {
  const raw = fs.readFileSync(file).toString('utf-8')
  const begin = raw.indexOf('---')
  const end = raw.indexOf('---', begin + 3)
  const properties = yaml.parse(raw.substring(begin, end)) ?? {}
  const body = raw.substring(end + 3).trim()
  return { properties: properties as Record<string, unknown>, body }
}

const toMillis = (value?: string) =>
  value ? DateTime.fromISO(value).toMillis() : Number.NaN

const postPathOf = (directory: string) =>
  directory.substring(POSTS_ROOT().length).split(path.sep).slice(1)

const fileOf = (postPath: string[]): PostFile => ({
  id: postPath.length > 1 ? postPath.join('/') : postPath[0],
  category: postPath.length > 1 ? postPath[0] : null,
  name: postPath[postPath.length - 1]
})

const declaredLang = (properties: PostProperties, body: string): Lang =>
  isLang(properties.lang)
    ? properties.lang
    : (getTextLang(`${properties.title} ${body.slice(0, 4000)}`) ?? 'en')

// A translation that names a source (translatedWith) is a machine one unless
// it says otherwise; with neither, the author wrote it
const translatorOf = (properties: Record<string, unknown>): Translator =>
  isTranslator(properties.translator)
    ? properties.translator
    : sourceOf(properties)
      ? 'machine'
      : 'author'

const sourceOf = (properties: Record<string, unknown>) =>
  typeof properties.translatedWith === 'string' &&
  properties.translatedWith.trim()
    ? properties.translatedWith.trim()
    : null

/**
 * The versions of the post in `directory`: its original, then each readable
 * translation in another supported language. Broken translation files are
 * left out here; `yarn check-translations` (scripts/translations.ts) fails
 * the export on them.
 */
const readVersions = (
  directory: string,
  id: string,
  originalLang: Lang,
  originalTitle: string
): PostVersion[] => {
  const versions: PostVersion[] = [
    {
      lang: originalLang,
      title: originalTitle,
      path: `/posts/${id}/`,
      original: true,
      translator: null,
      indexed: true
    }
  ]
  for (const lang of LANGUAGE_CODES) {
    if (lang === originalLang) continue
    const file = path.join(directory, `index.${lang}.md`)
    if (!fs.existsSync(file)) continue
    try {
      const { properties } = readFrontMatter(file)
      if (typeof properties.title !== 'string') continue
      const translator = translatorOf(properties)
      versions.push({
        lang,
        title: properties.title,
        path: `/posts/${id}/${lang}/`,
        original: false,
        translator,
        indexed: translator !== 'machine'
      })
    } catch {
      continue
    }
  }
  return versions
}

/**
 * Parses a blog post from a markdown file with YAML frontmatter.
 * @param config - The blog configuration containing URL and other settings
 * @param file - Path to the post's index.md
 * @param includeContent - Whether to parse and include the markdown content as HTML (default: false)
 * @returns A Post object with properties and optional content, or null if parsing fails
 */
export const parsePost = (
  config: Config,
  file: string,
  includeContent = false
): Post | null => {
  try {
    const directory = path.dirname(file)
    const postPath = postPathOf(directory)
    const { properties: raw, body } = readFrontMatter(file)
    const properties = raw as unknown as PostProperties
    const timestamp = DateTime.fromISO(properties.date).toMillis()
    const updated = toMillis(properties.updated)
    const modifiedTimestamp = Number.isFinite(updated) ? updated : timestamp
    const firstImage = firstMarkdownImage(body)
    const fileInfo = fileOf(postPath)
    const lang = declaredLang(properties, body)
    const versions = readVersions(
      directory,
      fileInfo.id,
      lang,
      properties.title
    )

    const post: Post = {
      properties,
      file: fileInfo,
      lang,
      path: `/posts/${fileInfo.id}/`,
      versions,
      translation: null,
      timestamp,
      modifiedTimestamp,
      firstImage
    }
    if (!includeContent) return post

    const md = getMarkdown({
      rootURL: `${config.url}/posts/${postPath.join('/')}`,
      publicPath: `posts/${postPath.join('/')}`
    })
    return { ...post, content: md.render(body) }
  } catch {
    return null
  }
}

/**
 * Parses the `lang` translation of the post in `directory`. Date, tags,
 * category and cover image come from the original; the title, description
 * and body from index.<lang>.md. Images resolve against the original's
 * folder, so a translation shares its photos.
 * @returns The translated post, or null when there is no such translation
 */
export const parseTranslation = (
  config: Config,
  directory: string,
  lang: Lang,
  includeContent = false
): Post | null => {
  const original = parsePost(config, path.join(directory, 'index.md'))
  if (!original || original.lang === lang) return null
  const version = original.versions.find((item) => item.lang === lang)
  if (!version) return null
  try {
    const { properties: raw, body } = readFrontMatter(
      path.join(directory, `index.${lang}.md`)
    )
    const translated = toMillis(
      typeof raw.translated === 'string' ? raw.translated : undefined
    )
    const originalUpdated = toMillis(original.properties.updated)
    const translator = translatorOf(raw)
    const source = sourceOf(raw)
    const post: Post = {
      ...original,
      properties: {
        ...original.properties,
        title: String(raw.title),
        description: typeof raw.description === 'string' ? raw.description : '',
        lang,
        translated:
          typeof raw.translated === 'string' ? raw.translated : undefined,
        translator,
        translatedWith: source ?? undefined
      },
      lang,
      path: version.path,
      translation: {
        originalLang: original.lang,
        originalPath: original.path,
        translator,
        source,
        // Only when both dates are known: a translation with no
        // `translated` date is not assumed to be behind
        stale:
          Number.isFinite(originalUpdated) &&
          Number.isFinite(translated) &&
          originalUpdated > translated,
        originalUpdated
      },
      modifiedTimestamp: Number.isFinite(translated)
        ? Math.max(translated, original.timestamp)
        : original.modifiedTimestamp,
      firstImage: firstMarkdownImage(body) ?? original.firstImage
    }
    if (!includeContent) return post

    const md = getMarkdown({
      rootURL: `${config.url}/posts/${original.file.id}`,
      publicPath: `posts/${original.file.id}`
    })
    return { ...post, content: md.render(body) }
  } catch {
    return null
  }
}

/**
 * The version of a post a route's segments name: [...id] for the original,
 * [...id, lang] for a translation.
 */
export const getPostVersion = (
  segment: string[],
  includeContent = false
): Post | null => {
  const config = getConfig()
  const last = segment[segment.length - 1]
  if (segment.length > 1 && isLang(last)) {
    const directory = path.join(POSTS_ROOT(), ...segment.slice(0, -1))
    if (fs.existsSync(path.join(directory, `index.${last}.md`))) {
      return parseTranslation(config, directory, last, includeContent)
    }
  }
  return parsePost(
    config,
    path.join(POSTS_ROOT(), ...segment, 'index.md'),
    includeContent
  )
}

/** The newest `translated` date among a post's translations in search, or NaN */
export const latestTranslation = (post: Post) => {
  const directory = path.join(POSTS_ROOT(), ...post.file.id.split('/'))
  let latest = Number.NaN
  // Only translations in search: an unreviewed machine translation does not
  // move the original's lastmod
  for (const version of post.versions) {
    if (version.original || !version.indexed) continue
    try {
      const { properties } = readFrontMatter(
        path.join(directory, `index.${version.lang}.md`)
      )
      const translated = toMillis(
        typeof properties.translated === 'string'
          ? properties.translated
          : undefined
      )
      if (
        Number.isFinite(translated) &&
        (!Number.isFinite(latest) || translated > latest)
      ) {
        latest = translated
      }
    } catch {
      continue
    }
  }
  return latest
}

/**
 * The page a list on a `lang` page links to for `post`: its version in that
 * language when it has one in search, otherwise the original.
 */
export const versionFor = (post: Post, lang?: Lang) =>
  post.versions.find((version) => version.lang === lang && version.indexed) ??
  post.versions[0]

/**
 * Comparison function for sorting posts in descending order by timestamp, then by title.
 * @param post1 - First post to compare
 * @param post2 - Second post to compare
 * @returns Negative if post1 is newer, positive if post2 is newer, 0 if equal
 */
export const postDescendingComparison = (post1: Post, post2: Post) => {
  if (post1.timestamp !== post2.timestamp)
    return post2.timestamp - post1.timestamp
  return post2.properties.title.localeCompare(post1.properties.title)
}

/**
 * Retrieves all blog posts from the contents directory.
 * Results are memoized for performance.
 * @returns An array of all posts without content
 */
export const getAllPosts = memoize((): Post[] => {
  const config = getConfig()
  const paths = readAllLeafDirectories(
    path.join(process.cwd(), 'contents', 'posts')
  )
  const posts = paths
    .map((filePath) =>
      parsePost(config, path.join(filePath, 'index.md'), false)
    )
    .filter((p): p is Post => p !== null)
  return posts
})

/**
 * Builds the Atom and JSON Feed documents from blog posts.
 * @param config - The blog configuration
 * @param sortedPosts - Posts sorted in the desired order
 * @returns The serialised Atom and JSON Feed documents
 */
export const buildFeeds = (config: Config, sortedPosts: Post[]) => {
  const feed = new Feed({
    title: config.title,
    description: config.description,
    link: config.url,
    id: config.url,
    language: 'th',
    copyright: 'All rights reserved 2022, Maythee Anegboonlap',
    generator: '@llun',
    image: `${config.url}/img/apple-touch-icon.png`,
    favicon: `${config.url}/img/favicon-32x32.png`,
    author: {
      name: 'Maythee Anegboonlap',
      email: 'contact@llun.dev',
      link: config.url
    },
    feedLinks: {
      json: `${config.url}/feeds/feed.json`,
      atom: `${config.url}/feeds/atom.xml`
    }
  })
  const firstFewPosts = sortedPosts.slice(0, 10)
  for (const post of firstFewPosts) {
    const contentPath = path.join(
      process.cwd(),
      'contents',
      'posts',
      post.file.id,
      'index.md'
    )
    const postWithContent = parsePost(config, contentPath, true)
    if (!postWithContent) continue

    const { properties, file, timestamp, content } = postWithContent
    feed.addItem({
      title: `${properties.title}`,
      id: `${config.url}/posts/${file.id}`,
      link: `${config.url}/posts/${file.id}`,
      description: properties.description,
      date: DateTime.fromMillis(timestamp).toJSDate(),
      image:
        properties.image &&
        `${config.url}/posts/${file.id}/${properties.image}`,
      content
    })
  }
  return {
    atom: feed.atom1(),
    json: feed.json1()
  }
}

export const getConfig = memoize((): Config => ({
  title: '@แนท',
  description: 'Life, Ride and Code',
  url: process.env.NEXT_PUBLIC_DOMAIN || 'https://www.llun.me'
}))
