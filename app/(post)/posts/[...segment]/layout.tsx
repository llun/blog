import React, { ReactNode } from 'react'

import { ThemeScript } from '../../../../components/ThemeScript'
import { rootMetadata, rootViewport } from '../../../../libs/rootLayout'
import { getPost } from './getPost'

import '../../../fonts/fonts.css'
import '../../../../public/css/globals.css'

export const metadata = rootMetadata

export const viewport = rootViewport

interface Props {
  params: Promise<{ segment: string[] }>
  children: ReactNode
}

// The root layout of a post, so that <html lang> is the post's language and
// matches its own hreflang code: th on a Thai original, nl on a Dutch
// translation. Search engines flag a page whose two language tags differ.
const PostLayout = async ({ params, children }: Props) => {
  const { segment } = await params
  const lang = getPost(segment)?.lang ?? 'en'
  return (
    // The theme script sets a class on <html> before React hydrates it
    <html lang={lang} suppressHydrationWarning>
      <head>
        {/* Before the first paint: the saved theme and its menu */}
        <ThemeScript />
      </head>
      <body>{children}</body>
    </html>
  )
}

export default PostLayout
