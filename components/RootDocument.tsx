import { Metadata } from 'next'
import React, { ReactNode } from 'react'

import { getConfig } from '../libs/blog'
import { HOME_DESCRIPTION, HOME_TITLE } from '../libs/seo'
import { getMetadata } from './Meta'
import { ThemeScript } from './ThemeScript'

// The <html> shell shared by the root layouts of pages without the site
// header: the post list, and the posts themselves

// Fallback for pages without their own metadata (error pages); every page
// sets its own title, description and canonical URL
export const rootMetadata: Metadata = getMetadata({
  url: getConfig().url,
  title: HOME_TITLE,
  description: HOME_DESCRIPTION
})

export const rootViewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#ffffff' },
    { media: '(prefers-color-scheme: dark)', color: '#0b0b0b' }
  ]
}

interface Props {
  // Language of the page's main content. It must match the page's own
  // hreflang code, or search engines see two languages for one page.
  lang: string
  children: ReactNode
}

export const RootDocument = ({ lang, children }: Props) => (
  // The theme script sets a class on <html> before React hydrates it
  <html lang={lang} suppressHydrationWarning>
    <head>
      {/* Before the first paint: the saved theme and its menu */}
      <ThemeScript />
    </head>
    <body>{children}</body>
  </html>
)
