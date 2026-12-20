import React, { ReactNode } from 'react'

import {
  RootDocument,
  rootMetadata,
  rootViewport
} from '../../../../components/RootDocument'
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
// matches its hreflang code: th on a Thai original, nl on a Dutch
// translation. Search engines read the two as one page in two languages when
// they differ.
const PostLayout = async ({ params, children }: Props) => {
  const { segment } = await params
  const post = getPost(segment)
  return <RootDocument lang={post?.lang ?? 'en'}>{children}</RootDocument>
}

export default PostLayout
