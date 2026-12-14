'use client'

import React from 'react'

import { PHOTO_SCRIPT } from './photoScript'
import { THEME_SCRIPT } from './themeScript'

interface Props {
  // Also show album photos as they load (photoScript.ts)
  photos?: boolean
}

// The inline script for the layout's <head>. A client component, so its text
// is sent once in the cached JavaScript rather than again in each page's data
// for React. The browser runs it from the HTML; React only hydrates the tag,
// and the client's copy of the text may differ from the server's minified one.
export const ThemeScript = ({ photos = false }: Props) => (
  <script
    // Found by this id in each exported page by scripts/check-theme.mjs
    id="theme-script"
    suppressHydrationWarning
    dangerouslySetInnerHTML={{
      __html: photos ? `${THEME_SCRIPT};${PHOTO_SCRIPT}` : THEME_SCRIPT
    }}
  />
)
