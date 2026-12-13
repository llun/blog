'use client'

import { useSyncExternalStore } from 'react'

const subscribe = (onChange: () => void) => {
  const observer = new MutationObserver(onChange)
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['class']
  })
  return () => observer.disconnect()
}

/** light or dark, from the class the theme script sets on <html>. */
export const useResolvedTheme = () =>
  useSyncExternalStore(
    subscribe,
    () =>
      document.documentElement.classList.contains('dark') ? 'dark' : 'light',
    () => undefined
  )
