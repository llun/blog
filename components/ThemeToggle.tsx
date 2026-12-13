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

// Plain markup: the theme script in the layout opens the menu and applies
// the choice (see themeScript.ts), so the menu needs no React on the page
export const ThemeToggle = () => (
  <div className="relative" data-theme-toggle="">
    <button
      type="button"
      className="theme-toggle"
      aria-label="Toggle theme"
      aria-expanded="false"
      aria-controls="theme-options"
      data-theme-trigger=""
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
    />
    <div className="theme-toggle-modal-content" data-theme-panel="" hidden>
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
          >
            <Icon width={16} height={16} />
            <span>{label}</span>
          </button>
        ))}
      </div>
    </div>
  </div>
)
