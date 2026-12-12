import React from 'react'
import { DateTime } from 'luxon'

import { type Post, versionFor } from '../libs/blog'
import type { Lang } from '../libs/i18n'
import { getTextLang } from '../libs/utils'
import PageLink from './PageLink'

interface Props {
  posts: Post[]
  // On a translated page, rows link to each post's version in this language
  // when it has one
  lang?: Lang
}

const PostList = ({ posts, lang }: Props) => {
  return (
    <ul className="post-list">
      {posts.map((post) => {
        const version = versionFor(post, lang)
        // "+EN" on a Thai post that has an English translation
        const others = post.versions
          .filter((item) => item.lang !== version.lang)
          .map((item) => item.lang)
        return (
          <li key={post.file.id} className="post-list-item">
            <time
              dateTime={post.properties.date}
              className="post-list-item-date"
            >
              {DateTime.fromMillis(post.timestamp)
                .setLocale('en-US')
                .toFormat('dd LLL yyyy')}
            </time>
            <PageLink
              href={version.path}
              className="post-list-item-title"
              title={version.title}
              lang={
                version.original ? getTextLang(version.title) : version.lang
              }
            >
              {version.title}
            </PageLink>
            <span className="post-list-item-tags">
              {post.file.category && (
                <span className="post-list-item-tag">{post.file.category}</span>
              )}
              {others.length > 0 && (
                <span
                  className="post-list-item-tag"
                  title={`Also in ${others.map((item) => item.toUpperCase()).join(', ')}`}
                >
                  {others.map((item) => `+${item.toUpperCase()}`).join(' ')}
                </span>
              )}
            </span>
          </li>
        )
      })}
    </ul>
  )
}

export default PostList
