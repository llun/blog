// The theme without React: this script runs inline in <head>, before the
// first paint. It sets the saved theme as next-themes did (the same `theme`
// key in localStorage, the same `light` or `dark` class and color-scheme on
// <html>) and runs the theme menu with listeners on the document, so the menu
// works before the page's scripts load. data-theme-choice on <html> holds the
// choice (light, dark or system); ThemeToggle.css shows its icon from it.
// ThemeToggle renders the menu closed and React never changes it afterwards.
//
// The function is sent as its source text: it must not use anything from
// outside its body. `yarn check-theme` runs the copy in each exported page.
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

  let open: Element | null = null
  let theme = ''
  // The open menu marks the saved choice, also when another tab changes it
  const mark = (menu: Element) => {
    const choice = root.getAttribute('data-theme-choice')
    menu.querySelectorAll('[data-theme-option]').forEach((option) => {
      const selected = option.getAttribute('data-theme-option') === choice
      option.setAttribute('aria-pressed', String(selected))
      option.classList.toggle('theme-toggle-modal-button-selected', selected)
    })
  }
  const apply = (choice: string) => {
    const known = choice === 'light' || choice === 'dark'
    theme = known ? choice : dark.matches ? 'dark' : 'light'
    root.classList.remove(theme === 'dark' ? 'light' : 'dark')
    root.classList.add(theme)
    root.style.colorScheme = theme
    root.setAttribute('data-theme-choice', known ? choice : 'system')
    if (open) mark(open)
  }
  apply(read())
  // After a hydration error React 19 renders the page again from scratch and
  // clears every attribute of <html> first: put the theme back
  new MutationObserver(() => {
    if (
      !root.classList.contains(theme) ||
      !root.hasAttribute('data-theme-choice')
    ) {
      apply(read())
    }
  }).observe(root, {
    attributes: true,
    attributeFilter: ['class', 'data-theme-choice']
  })

  const show = (menu: Element, visible: boolean) => {
    menu
      .querySelectorAll<HTMLElement>('[data-theme-panel]')
      .forEach((panel) => {
        panel.hidden = !visible
      })
    menu
      .querySelector('[data-theme-trigger]')
      ?.setAttribute('aria-expanded', String(visible))
    if (visible) mark(menu)
  }
  // Focus goes back to the button, so closing from an option doesn't drop it
  // to the body, and without scrolling to it, so closing a menu opened before
  // a scroll doesn't jump to the top of the page
  const close = (focus: boolean) => {
    if (!open) return
    const menu = open
    open = null
    show(menu, false)
    if (focus) {
      menu
        .querySelector<HTMLElement>('[data-theme-trigger]')
        ?.focus({ preventScroll: true })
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
        // Private mode: the theme still changes on this page
      }
      apply(choice)
    }
    close(true)
  })
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') close(true)
  })
  // Tabbing out of the open menu closes it. Focus that goes nowhere (a click
  // on the backdrop, another window) leaves it to the click.
  document.addEventListener('focusout', (event) => {
    const next = event.relatedTarget
    if (open && next instanceof Node && !open.contains(next)) close(false)
  })
  dark.addEventListener('change', () => apply(read()))
  addEventListener('storage', (event) => {
    if (event.key === 'theme') apply(event.newValue || 'system')
  })
  // Back can restore a page from the back/forward cache with the theme it
  // had when it was left
  addEventListener('pageshow', (event) => {
    if (event.persisted) apply(read())
  })
}

export const THEME_SCRIPT = `(${script.toString()})()`
