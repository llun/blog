import React, { ReactNode } from 'react'

import { ThemeScript } from '../../components/ThemeScript'
import { rootMetadata, rootViewport } from '../../libs/rootLayout'

import '../fonts/fonts.css'
import '../../public/css/globals.css'

export const metadata = rootMetadata

export const viewport = rootViewport

interface Props {
  children: ReactNode
}

// The post list is in English. Posts have their own root layout, in
// app/(post), so that <html lang> can follow each post's language.
const RootLayout = ({ children }: Props) => {
  return (
    // The theme script sets a class on <html> before React hydrates it
    <html lang="en" suppressHydrationWarning>
      <head>
        {/* Before the first paint: the saved theme and its menu */}
        <ThemeScript />
      </head>
      <body>{children}</body>
    </html>
  )
}

export default RootLayout
