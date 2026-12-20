import { Metadata } from 'next'

import { getMetadata } from '../components/Meta'
import { getConfig } from './blog'
import { HOME_DESCRIPTION, HOME_TITLE } from './seo'

// Shared by the root layouts of pages without the site header: the post
// list, app/(noheader), and the posts, app/(post)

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
