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

/**
 * light or dark, from the class the theme script (themeScript.ts) sets on
 * <html>. undefined while a server-rendered component hydrates, as the server
 * can't know it: a map waits for it, so it is built once, in its style.
 */
export const useResolvedTheme = () =>
  useSyncExternalStore(
    subscribe,
    () =>
      document.documentElement.classList.contains('dark') ? 'dark' : 'light',
    () => undefined
  )
