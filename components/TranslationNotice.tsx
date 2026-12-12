import React from 'react'

import type { TranslationState } from '../libs/blog'
import { Lang, translationText } from '../libs/i18n'
import PageLink from './PageLink'

interface Props {
  lang: Lang
  translation: TranslationState
}

// One ruled line above a translation's body, in the translation's language:
// who translated it when the author did not (naming the translatedWith
// source), and whether the original changed after it was translated. An
// up-to-date translation by the author shows nothing.
const TranslationNotice = ({ lang, translation }: Props) => {
  const text = translationText(lang, translation.originalLang)
  const lines = [
    ...(translation.translator === 'author'
      ? []
      : [
          text.machine(
            translation.source,
            translation.translator === 'machine-reviewed'
          )
        ]),
    ...(translation.stale ? [text.stale(translation.originalUpdated)] : [])
  ]
  if (lines.length === 0) return null
  return (
    <p className="translation-notice" lang={lang}>
      {lines.join(' ')}{' '}
      <PageLink
        href={translation.originalPath}
        hrefLang={translation.originalLang}
        className="translation-notice-link"
      >
        {text.readOriginal}
      </PageLink>
    </p>
  )
}

export default TranslationNotice
