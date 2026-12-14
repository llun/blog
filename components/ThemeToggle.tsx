'use client'

import { Moon, Sun } from 'lucide-react'
import React from 'react'

import { SystemIcon } from './icons'

const OPTIONS = [
  { value: 'light', label: 'Light', name: 'Light mode', Icon: Sun },
  { value: 'dark', label: 'Dark', name: 'Dark mode', Icon: Moon },
  {
    value: 'system',
    label: 'System',
    name: 'System preference',
    Icon: SystemIcon
  }
]

// A client component only so that its markup is sent once, in the cached
// JavaScript, rather than again in each page's data for React: it has no
// state. Plain markup, rendered closed: the theme script in the layout's <head>
// (themeScript.ts) opens it, marks the saved choice and applies a new one, so
// the menu works before the page's scripts load and needs no React. The
// button shows the saved choice's icon from data-theme-choice on <html>
// (ThemeToggle.css). The elements whose attributes the script changes carry
// suppressHydrationWarning: a menu opened before React hydrates the page is
// expected to differ from this markup, and React leaves it as it is.
export const ThemeToggle = () => (
  <div className="relative" data-theme-toggle="">
    <button
      type="button"
      className="theme-toggle"
      aria-label="Toggle theme"
      aria-expanded="false"
      aria-controls="theme-options"
      data-theme-trigger=""
      suppressHydrationWarning
    >
      <Sun size={16} className="theme-icon theme-icon-light" aria-hidden />
      <Moon size={16} className="theme-icon theme-icon-dark" aria-hidden />
      <SystemIcon
        width={16}
        height={16}
        className="theme-icon theme-icon-system"
        aria-hidden
      />
    </button>
    <div
      className="theme-toggle-modal"
      aria-hidden="true"
      data-theme-panel=""
      data-theme-backdrop=""
      hidden
      suppressHydrationWarning
    />
    <div
      className="theme-toggle-modal-content"
      data-theme-panel=""
      hidden
      suppressHydrationWarning
    >
      <div
        className="theme-toggle-modal-button-container"
        id="theme-options"
        role="group"
        aria-label="Theme"
      >
        {OPTIONS.map(({ value, label, name, Icon }) => (
          <button
            key={value}
            type="button"
            className="theme-toggle-modal-button"
            aria-label={name}
            aria-pressed="false"
            data-theme-option={value}
            suppressHydrationWarning
          >
            <Icon width={16} height={16} />
            <span>{label}</span>
          </button>
        ))}
      </div>
    </div>
  </div>
)
