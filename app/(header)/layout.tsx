import { Metadata } from 'next'
import React, { ReactNode } from 'react'

import { getConfig } from '../../libs/blog'
import { HOME_DESCRIPTION, HOME_TITLE } from '../../libs/seo'
import Footer from '../../components/Footer'
import Header from '../../components/Header'
import { getMetadata } from '../../components/Meta'
import { ThemeScript } from '../../components/ThemeScript'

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
  const { title, url } = getConfig()

  return (
    // The theme script sets a class on <html> before React hydrates it
    <html lang="en" suppressHydrationWarning>
      <head>
        {/* Before the first paint: the saved theme and its menu, and album
            photos shown as they load */}
        <ThemeScript photos />
      </head>
      <body>
        <div id="app-root" className="layout-div">
          <Header title={title} url={url} />
          <main className="main-container">{children}</main>
          <Footer />
        </div>
      </body>
    </html>
  )
}

export default RootLayout
