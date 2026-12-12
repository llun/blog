import _ from 'lodash'
import { Metadata } from 'next'
import React, { use } from 'react'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { ArrowLeft, Map as MapIcon } from 'lucide-react'
import { DateTime } from 'luxon'

import { ThemeToggle } from '../../../../components/ThemeToggle'
import { getMetadata } from '../../../../components/Meta'
import Breadcrumbs from '../../../../components/Breadcrumbs'
import { GalleryIcon } from '../../../../components/icons'
import JsonLd from '../../../../components/JsonLd'
import LanguageSwitch from '../../../../components/LanguageSwitch'
import TranslationNotice from '../../../../components/TranslationNotice'
import PageLink from '../../../../components/PageLink'
import Pager from '../../../../components/Pager'
import PostList from '../../../../components/PostList'
import {
  Post,
  getAllPosts,
  getConfig,
  getPostVersion,
  versionFor
} from '../../../../libs/blog'
import { LANGUAGES, translatedFromLabel } from '../../../../libs/i18n'
import {
  Crumb,
  blogPosting,
  breadcrumbList,
  graph
} from '../../../../libs/structuredData'
import {
  adjacentPosts,
  postCountries,
  relatedPosts
} from '../../../../libs/related'
import {
  defaultImage,
  firstParagraph,
  fitDescription,
  monthYear,
  pageTitle,
  socialImage,
  toIsoDate
} from '../../../../libs/seo'
import { getTextLang, isSinglePathSegment } from '../../../../libs/utils'

const getPost = _.memoize(
  (segment: string[]) => {
    if (!segment.every(isSinglePathSegment)) {
      return null
    }
    return getPostVersion(segment, true)
  },
  (segment: string[]) => JSON.stringify(segment)
)

// Only the originals and translations listed below exist; /posts/<id>/en/ on
// an English original, or any other path, is a 404 in development too
export const dynamicParams = false

interface Props {
  params: Promise<{ segment: string[] }>
}

export const generateStaticParams = async () => {
  const posts = getAllPosts()
  return posts.flatMap((post) =>
    post.versions.map((version) => ({
      segment: [
        ...post.file.id.split('/'),
        ...(version.original ? [] : [version.lang])
      ]
    }))
  )
}

const CATEGORY_LABEL: Record<string, string> = {
  dev: 'Code',
  ride: 'Ride'
}

// Title, description and social image, shared by the metadata and JSON-LD
const getPostSeo = (post: Post) => {
  const { url } = getConfig()
  const { properties, file, content, firstImage } = post
  const label = CATEGORY_LABEL[file.category ?? ''] ?? 'Life'
  const heroImage = properties.image
    ? { src: properties.image, alt: properties.title }
    : firstImage
  return {
    url,
    path: post.path,
    title: pageTitle(
      properties.title,
      `${label} post, ${monthYear(post.timestamp)}`
    ),
    description: fitDescription(
      properties.description,
      firstParagraph(content),
      `A ${label.toLowerCase()} post on @แนท from ${monthYear(post.timestamp)}.`,
      '@แนท is a personal blog about life, cycling and code.'
    ),
    image:
      (heroImage &&
        socialImage(
          url,
          `posts/${file.id}/${heroImage.src}`,
          heroImage.alt || properties.title
        )) ||
      defaultImage(url, properties.title)
  }
}

// Home > Posts > (Code | Ride) > post
const getPostCrumbs = (post: Post): Crumb[] => [
  { name: 'Home', path: '/' },
  { name: 'Posts', path: '/posts' },
  ...(post.file.category
    ? [
        {
          name: CATEGORY_LABEL[post.file.category] ?? post.file.category,
          path: `/tags/${post.file.category}`
        }
      ]
    : []),
  { name: post.properties.title, path: post.path }
]

export const generateMetadata = async ({
  params
}: Props): Promise<Metadata> => {
  const { segment } = await params
  const post = getPost(segment)
  if (!post) {
    return getMetadata({
      url: getConfig().url,
      title: pageTitle('Post not found'),
      description: 'This post does not exist on @แนท.',
      noindex: true
    })
  }

  // hreflang: every version in search, and x-default on the original. An
  // unreviewed machine translation is noindex and left out of the set.
  const indexed = post.versions.filter((version) => version.indexed)
  const inSearch = indexed.some((version) => version.path === post.path)
  const languages =
    inSearch && indexed.length > 1
      ? {
          ...Object.fromEntries(
            indexed.map((version) => [version.lang, version.path])
          ),
          'x-default': post.versions[0].path
        }
      : undefined
  return getMetadata({
    ...getPostSeo(post),
    noindex: !inSearch,
    locale: LANGUAGES[post.lang].locale,
    alternateLocales: languages
      ? indexed
          .filter((version) => version.lang !== post.lang)
          .map((version) => LANGUAGES[version.lang].locale)
      : undefined,
    languages,
    article: {
      publishedTime: toIsoDate(post.timestamp),
      modifiedTime: toIsoDate(post.modifiedTimestamp),
      tags: post.properties.tags
    }
  })
}

const PostPage = ({ params }: Props) => {
  const { segment } = use(params)
  const post = getPost(segment)
  if (!post) {
    return notFound()
  }

  const { properties, content } = post
  const seo = getPostSeo(post)
  const crumbs = getPostCrumbs(post)
  const allPosts = getAllPosts()
  const { older, newer } = adjacentPosts(post, allPosts)
  const related = relatedPosts(post, allPosts).filter(
    (other) =>
      other.file.id !== older?.file.id && other.file.id !== newer?.file.id
  )
  const countries = postCountries(post)
  const { lang } = post
  // An original's English title on a Thai post stays unmarked (the page is
  // English) as before; a translation's title is in its language
  const titleLang = post.translation ? lang : getTextLang(properties.title)
  // On a translation, links to other posts go to their version in the same
  // language when they have one
  const linkTo = (other: Post) =>
    versionFor(other, post.translation ? lang : undefined)
  return (
    <main className="main-container">
      <JsonLd
        data={graph(
          blogPosting(seo.url, post, seo.description, seo.image),
          breadcrumbList(seo.url, crumbs)
        )}
      />
      <div className="post-header">
        <Link className="key" href="/">
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Home
        </Link>
        <ThemeToggle />
      </div>

      <Breadcrumbs crumbs={crumbs} />
      <header className="post-head">
        <h1 className="post-title" lang={titleLang}>
          {properties.title}
        </h1>
        <div className="post-meta-row">
          <p className="post-meta">
            <time dateTime={properties.date}>
              {DateTime.fromMillis(post.timestamp)
                .setLocale('en-US')
                .toFormat('dd LLL yyyy')}
            </time>
            {post.file.category && (
              <span>
                <PageLink
                  href={`/tags/${post.file.category}/`}
                  className="post-meta-link"
                >
                  {post.file.category}
                </PageLink>
              </span>
            )}
            {post.translation && (
              <span lang="en">
                {translatedFromLabel(post.translation.originalLang)}
              </span>
            )}
          </p>
          <LanguageSwitch versions={post.versions} current={post.path} />
        </div>
      </header>

      {post.translation && (
        <TranslationNotice lang={lang} translation={post.translation} />
      )}

      <div
        className="post-body prose"
        lang={lang}
        dangerouslySetInnerHTML={{ __html: content || '' }}
      />

      {countries.length > 0 && (
        <section className="page-section" aria-labelledby="post-rides">
          <h2 id="post-rides" className="page-section-title">
            Rides in {countries.map((country) => country.name).join(' and ')}
          </h2>
          <div className="flex flex-wrap gap-2">
            {countries.flatMap((country) => [
              <Link
                key={`${country.slug}-map`}
                className="key"
                href={`/tags/ride/${country.slug}/`}
              >
                <MapIcon className="h-4 w-4" aria-hidden="true" />
                {country.name} ride map
              </Link>,
              <Link
                key={`${country.slug}-photos`}
                className="key"
                href={`/tags/ride/${country.slug}/gallery/`}
              >
                <GalleryIcon className="h-4 w-4" aria-hidden="true" />
                {country.name} ride photos
              </Link>
            ])}
          </div>
        </section>
      )}

      <section className="page-section">
        <Pager
          label="More posts"
          previous={
            older && {
              href: linkTo(older).path,
              title: linkTo(older).title
            }
          }
          previousLabel="Older post"
          next={
            newer && {
              href: linkTo(newer).path,
              title: linkTo(newer).title
            }
          }
          nextLabel="Newer post"
        />
      </section>

      {related.length > 0 && (
        <section className="page-section" aria-labelledby="post-related">
          <h2 id="post-related" className="page-section-title">
            Related posts
          </h2>
          <PostList
            posts={related}
            lang={post.translation ? lang : undefined}
          />
        </section>
      )}

      <Link className="key mt-10 mb-8" href="/">
        <ArrowLeft className="h-4 w-4" aria-hidden="true" />
        Home
      </Link>
    </main>
  )
}

export default PostPage
