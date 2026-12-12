import { DateTime } from 'luxon'

/**
 * Languages a post can be written or translated in. A translation of a post
 * is `index.<code>.md` next to its `index.md`, served at /posts/<id>/<code>/.
 */
export const LANGUAGES = {
  th: { label: 'ไทย', locale: 'th_TH' },
  en: { label: 'English', locale: 'en_US' },
  nl: { label: 'Nederlands', locale: 'nl_NL' }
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
  th: { th: 'ภาษาไทย', en: 'ภาษาอังกฤษ', nl: 'ภาษาดัตช์' },
  en: { th: 'Thai', en: 'English', nl: 'Dutch' },
  nl: { th: 'Thais', en: 'Engels', nl: 'Nederlands' }
}

const formatDate = (timestamp: number) =>
  DateTime.fromMillis(timestamp).setLocale('en-US').toFormat('d LLL yyyy')

interface NoticeText {
  stale: (updated: number) => string
  // Who translated it, e.g. "Translated from English with DeepL, not
  // written by the author"; reviewed when the author checked it
  machine: (source: string | null, reviewed: boolean) => string
  readOriginal: string
}

const NOTICE: Record<Lang, (from: string) => NoticeText> = {
  th: (from) => ({
    stale: (updated) => `ต้นฉบับมีการแก้ไขเมื่อ ${formatDate(updated)} หลังจากแปลฉบับนี้`,
    machine: (source, reviewed) =>
      `แปลจาก${from}${source ? `ด้วย ${source}` : 'ด้วยเครื่อง'}${
        reviewed ? ' ผู้เขียนตรวจทานแล้ว แต่ไม่ได้เขียนเอง' : ' ไม่ได้เขียนโดยผู้เขียนเอง'
      }`,
    readOriginal: 'อ่านต้นฉบับ'
  }),
  en: (from) => ({
    stale: (updated) =>
      `The original was updated on ${formatDate(updated)}, after this translation.`,
    machine: (source, reviewed) =>
      `${source ? `Translated from ${from} with ${source}` : `Machine-translated from ${from}`}${
        reviewed
          ? ', checked but not written by the author.'
          : ', not written by the author.'
      }`,
    readOriginal: 'Read the original'
  }),
  nl: (from) => ({
    stale: (updated) =>
      `Het origineel is op ${formatDate(updated)} bijgewerkt, na deze vertaling.`,
    machine: (source, reviewed) =>
      `${source ? `Vertaald uit het ${from} met ${source}` : `Machinaal vertaald uit het ${from}`}${
        reviewed
          ? ', gecontroleerd maar niet geschreven door de auteur.'
          : ', niet geschreven door de auteur.'
      }`,
    readOriginal: 'Lees het origineel'
  })
}

/** Notices on a translated page, written in the translation's language */
export const translationText = (pageLang: Lang, originalLang: Lang) =>
  NOTICE[pageLang](LANGUAGE_NAME[pageLang][originalLang])

/** "Translated from English", for the English meta line under the title */
export const translatedFromLabel = (originalLang: Lang) =>
  `Translated from ${LANGUAGE_NAME.en[originalLang]}`
