import React from 'react'

import type { PostVersion } from '../libs/blog'
import { LANGUAGES } from '../libs/i18n'
import PageLink from './PageLink'

interface Props {
  versions: PostVersion[]
  // Site path of the version on screen
  current: string
}

// Square keys at the end of the post's date line, one per language, each in
// its own script; the version on screen is the filled key. Plain links with
// hreflang, so the switch needs no script. Only posts with a translation get
// one.
const LanguageSwitch = ({ versions, current }: Props) => {
  if (versions.length < 2) return null
  return (
    <nav className="language-switch" aria-label="Language">
      {versions.map((version) => {
        const active = version.path === current
        return (
          <PageLink
            key={version.lang}
            href={version.path}
            hrefLang={version.lang}
            lang={version.lang}
            className={
              active
                ? 'language-switch-key language-switch-key-active'
                : 'language-switch-key'
            }
            aria-current={active ? 'page' : undefined}
          >
            {LANGUAGES[version.lang].label}
          </PageLink>
        )
      })}
    </nav>
  )
}

export default LanguageSwitch
