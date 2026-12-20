import React, { ReactNode } from 'react'

import {
  RootDocument,
  rootMetadata,
  rootViewport
} from '../../components/RootDocument'

import '../fonts/fonts.css'
import '../../public/css/globals.css'

export const metadata = rootMetadata

export const viewport = rootViewport

interface Props {
  children: ReactNode
}

// The post list is in English; posts have their own root layout, in
// app/(post), so that <html lang> can follow each post's language
const RootLayout = ({ children }: Props) => (
  <RootDocument lang="en">{children}</RootDocument>
)

export default RootLayout
