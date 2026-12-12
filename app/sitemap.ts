import type { MetadataRoute } from 'next'

import { Post, getAllPosts, getConfig, latestTranslation } from '../libs/blog'
import { getAllAlbums } from '../libs/gallery'
import { generateStaticParams as generateTagParams } from './(header)/tags/[tag]/page'
import { COUNTRY } from './(header)/tags/ride/countries'

// Required by output: 'export' — without it the build refuses to collect this
// route because it cannot prove the sitemap is generated at build time
export const dynamic = 'force-static'

type SitemapEntry = MetadataRoute.Sitemap[number]

// trailingSlash is enabled, so every exported page lives at <path>/index.html
// and its canonical url has to keep the trailing slash.
const pageUrl = (origin: string, pathname: string) => {
  const segments = pathname
    .split('/')
    .filter((segment) => segment.length > 0)
    .map((segment) => encodeURIComponent(segment))
  return [origin, ...segments, ''].join('/')
}

const lastModified = (timestamp: number) =>
  Number.isFinite(timestamp) ? new Date(timestamp) : undefined

const newestTimestamp = (timestamps: number[]) => {
  const valid = timestamps.filter((timestamp) => Number.isFinite(timestamp))
  if (valid.length === 0) return Number.NaN
  return valid.reduce((newest, timestamp) =>
    timestamp > newest ? timestamp : newest
  )
}

const dedupe = (entries: SitemapEntry[]) => {
  const seen = new Set<string>()
  return entries.filter((entry) => {
    if (seen.has(entry.url)) return false
    seen.add(entry.url)
    return true
  })
}

const sitemap = async (): Promise<MetadataRoute.Sitemap> => {
  const origin = getConfig().url.replace(/\/+$/, '')
  const url = (pathname: string) => pageUrl(origin, pathname)

  const posts = getAllPosts()
  const albums = getAllAlbums()
  const tags = await generateTagParams()

  const categoryTimestamp = (category: string) =>
    newestTimestamp(
      posts
        .filter((post) => post.file.category === category)
        .map((post) => post.modifiedTimestamp)
    )

  const latestPost = newestTimestamp(
    posts.map((post) => post.modifiedTimestamp)
  )
  const latestBird = newestTimestamp(
    albums
      .filter((album) => album.section === 'birds')
      .map((album) => album.timestamp)
  )
  const latestGalleryAlbum = newestTimestamp(
    albums.filter((album) => !album.section).map((album) => album.timestamp)
  )

  // A post and each translation in search, linked to one another. The
  // original's lastmod moves when a translation is added or updated, since
  // its page gains the language switch and hreflang.
  const postEntries = (post: Post): SitemapEntry[] => {
    const versions = post.versions.filter((version) => version.indexed)
    const translated = latestTranslation(post)
    const alternates =
      versions.length > 1
        ? {
            languages: {
              ...Object.fromEntries(
                versions.map((version) => [version.lang, url(version.path)])
              ),
              'x-default': url(post.path)
            }
          }
        : undefined
    return versions.map((version) => ({
      url: url(version.path),
      // 'updated' in front matter or the publish date, or the newest
      // 'translated' date when that is later: every version of the post
      // carries the same switch and hreflang set
      lastModified: lastModified(
        newestTimestamp([post.modifiedTimestamp, translated])
      ),
      changeFrequency: 'yearly' as const,
      priority: 0.7,
      ...(alternates ? { alternates } : null)
    }))
  }

  return dedupe([
    {
      url: url('/'),
      lastModified: lastModified(latestPost),
      changeFrequency: 'weekly',
      priority: 1
    },
    {
      url: url('/posts'),
      lastModified: lastModified(latestPost),
      changeFrequency: 'weekly',
      priority: 0.8
    },
    ...(albums.some((album) => album.section === 'birds')
      ? [
          {
            url: url('/birds'),
            lastModified: lastModified(latestBird),
            changeFrequency: 'monthly' as const,
            priority: 0.7
          }
        ]
      : []),
    {
      url: url('/gallery'),
      lastModified: lastModified(latestGalleryAlbum),
      changeFrequency: 'monthly',
      priority: 0.8
    },
    {
      url: url('/tags/ride'),
      lastModified: lastModified(categoryTimestamp('ride')),
      changeFrequency: 'weekly',
      priority: 0.8
    },
    ...tags.map(({ tag }): SitemapEntry => ({
      url: url(`/tags/${tag}`),
      lastModified: lastModified(categoryTimestamp(tag)),
      changeFrequency: 'weekly',
      priority: 0.8
    })),
    // The ride photo grids (/tags/ride/<country>/gallery/) are noindex, so
    // only the map pages are listed
    ...Object.values(COUNTRY).map((country): SitemapEntry => ({
      url: url(`/tags/ride/${country}`),
      changeFrequency: 'monthly',
      priority: 0.7
    })),
    ...posts.flatMap(postEntries),
    ...albums.map((album): SitemapEntry => ({
      url: url(`/${album.section ?? 'gallery'}/${album.name}`),
      lastModified: lastModified(album.timestamp),
      changeFrequency: 'yearly',
      priority: 0.6
    }))
  ])
}

export default sitemap
