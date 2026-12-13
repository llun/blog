import { Metadata } from 'next'
import React, { ReactNode } from 'react'

import { getMetadata } from '../../components/Meta'
import { PHOTO_SCRIPT } from '../../components/photoScript'
import { THEME_SCRIPT } from '../../components/themeScript'
import { getConfig } from '../../libs/blog'
import { HOME_DESCRIPTION, HOME_TITLE } from '../../libs/seo'

import '../fonts/fonts.css'
import '../../public/css/globals.css'

const config = getConfig()
const { url } = config

// Fallback for pages without their own metadata (error pages); every page
// sets its own title, description and canonical URL
export const metadata: Metadata = getMetadata({
  url,
  title: HOME_TITLE,
  description: HOME_DESCRIPTION
})

export const viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#ffffff' },
    { media: '(prefers-color-scheme: dark)', color: '#0b0b0b' }
  ]
}
interface Props {
  children: ReactNode
}

const RootLayout = ({ children }: Props) => {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT + ';' + PHOTO_SCRIPT }} />
      </head>
      <body>
        {children}
      </body>
    </html>
  )
}

export default RootLayout
