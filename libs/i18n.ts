import { DateTime } from 'luxon'

/**
 * Languages a post can be written or translated in. A translation of a post
 * is `index.<code>.md` next to its `index.md`, served at /posts/<id>/<code>/.
 */
export const LANGUAGES = {
  th: { label: 'ไทย', locale: 'th_TH' },
  en: { label: 'English', locale: 'en_US' }
} as const

export type Lang = keyof typeof LANGUAGES

export const LANGUAGE_CODES = Object.keys(LANGUAGES) as Lang[]

export const isLang = (value: unknown): value is Lang =>
  typeof value === 'string' && Object.hasOwn(LANGUAGES, value)

// Who translated a post. A machine translation is labelled on the page and
// kept out of search until it is marked machine-reviewed.
export const TRANSLATORS = ['author', 'machine', 'machine-reviewed'] as const
export type Translator = (typeof TRANSLATORS)[number]

export const isTranslator = (value: unknown): value is Translator =>
  TRANSLATORS.includes(value as Translator)

// A language's name, written in the language the page is in
const LANGUAGE_NAME: Record<Lang, Record<Lang, string>> = {
  th: { th: 'ภาษาไทย', en: 'ภาษาอังกฤษ' },
  en: { th: 'Thai', en: 'English' }
}

const formatDate = (timestamp: number) =>
  DateTime.fromMillis(timestamp).setLocale('en-US').toFormat('d LLL yyyy')

/** Notices on a translated page, written in the translation's language */
export const translationText = (pageLang: Lang, originalLang: Lang) => {
  const from = LANGUAGE_NAME[pageLang][originalLang]
  if (pageLang === 'th') {
    return {
      stale: (updated: number) =>
        `ต้นฉบับมีการแก้ไขเมื่อ ${formatDate(updated)} หลังจากแปลฉบับนี้`,
      machine: `แปลด้วยเครื่องจาก${from}`,
      readOriginal: 'อ่านต้นฉบับ'
    }
  }
  return {
    stale: (updated: number) =>
      `The original was updated on ${formatDate(updated)}, after this translation.`,
    machine: `Machine-translated from ${from}.`,
    readOriginal: 'Read the original'
  }
}

/** "Translated from English", for the English meta line under the title */
export const translatedFromLabel = (originalLang: Lang) =>
  `Translated from ${LANGUAGE_NAME.en[originalLang]}`
