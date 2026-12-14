// The theme menu without React: one inline script in <head> sets the saved
// theme before the first paint (as next-themes did, same `theme` key in
// localStorage and the same `light`/`dark` class on <html>) and handles the
// menu with listeners on the document, so pages without React keep it.
// data-theme-choice on <html> holds the choice (light, dark or system); CSS
// shows the matching icon from it.
const script = () => {
  const root = document.documentElement
  const dark = matchMedia('(prefers-color-scheme: dark)')
  const read = () => {
    try {
      return localStorage.getItem('theme') || 'system'
    } catch {
      return 'system'
    }
  }
  const apply = (choice: string) => {
    const known = choice === 'light' || choice === 'dark'
    const theme = known ? choice : dark.matches ? 'dark' : 'light'
    root.classList.remove('light', 'dark')
    root.classList.add(theme)
    root.style.colorScheme = theme
    root.setAttribute('data-theme-choice', known ? choice : 'system')
  }
  apply(read())

  let open: Element | null = null
  const show = (menu: Element, visible: boolean) => {
    menu.querySelectorAll<HTMLElement>('[data-theme-panel]').forEach((panel) => {
      panel.hidden = !visible
    })
    menu
      .querySelector('[data-theme-trigger]')
      ?.setAttribute('aria-expanded', String(visible))
    const choice = read()
    menu.querySelectorAll('[data-theme-option]').forEach((option) => {
      const selected = option.getAttribute('data-theme-option') === choice
      option.setAttribute('aria-pressed', String(selected))
      option.classList.toggle('theme-toggle-modal-button-selected', selected)
    })
  }
  // Focus goes back to the button, so closing from an option doesn't drop it
  // to the body
  const close = (focus: boolean) => {
    if (!open) return
    const menu = open
    open = null
    show(menu, false)
    if (focus) {
      menu.querySelector<HTMLElement>('[data-theme-trigger]')?.focus()
    }
  }
  document.addEventListener('click', (event) => {
    const target = (event.target as Element | null)?.closest?.(
      '[data-theme-trigger],[data-theme-option],[data-theme-backdrop]'
    )
    const menu = target?.closest('[data-theme-toggle]')
    if (!target || !menu) return
    if (target.hasAttribute('data-theme-trigger')) {
      if (open === menu) return close(false)
      close(false)
      open = menu
      return show(menu, true)
    }
    const choice = target.getAttribute('data-theme-option')
    if (choice) {
      try {
        localStorage.setItem('theme', choice)
      } catch {
        // Private mode: the theme still changes for this page
      }
      apply(choice)
    }
    close(true)
  })
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') close(true)
  })
  dark.addEventListener('change', () => apply(read()))
  addEventListener('storage', (event) => {
    if (event.key === 'theme') apply(event.newValue || 'system')
  })
  // Pages without React are separate documents: Back restores one from the
  // back/forward cache with the theme it had when it was left
  addEventListener('pageshow', (event) => {
    if (event.persisted) apply(read())
  })
}

export const THEME_SCRIPT = `(${script.toString()})()`
