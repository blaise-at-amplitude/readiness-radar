export type Theme = 'light' | 'dark'

const THEME_KEY = 'radar.theme'
const DARK_QUERY = '(prefers-color-scheme: dark)'

function storedTheme(): Theme | null {
  const value = localStorage.getItem(THEME_KEY)
  return value === 'light' || value === 'dark' ? value : null
}

export function currentTheme(): Theme {
  return storedTheme() ?? (window.matchMedia(DARK_QUERY).matches ? 'dark' : 'light')
}

export function applyTheme(theme: Theme = currentTheme()): void {
  const root = document.documentElement
  root.classList.toggle('dark', theme === 'dark')
  root.style.colorScheme = theme
}

export function toggleTheme(): Theme {
  const next: Theme = currentTheme() === 'dark' ? 'light' : 'dark'
  localStorage.setItem(THEME_KEY, next)
  applyTheme(next)
  return next
}

export function followSystemTheme(): () => void {
  const media = window.matchMedia(DARK_QUERY)
  const onChange = () => {
    if (storedTheme() === null) applyTheme()
  }
  media.addEventListener('change', onChange)
  return () => media.removeEventListener('change', onChange)
}
