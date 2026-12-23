import { create } from 'zustand'
import { parseThemePreference, resolveTheme, toggleTheme, type Theme, type ThemePreference } from './theme'

const STORAGE_KEY = 'harness.theme'

interface ThemeState {
  preference: ThemePreference
  theme: Theme
  toggle(): void
}

const systemQuery = () => window.matchMedia('(prefers-color-scheme: dark)')

function readStored(): ThemePreference {
  try {
    return parseThemePreference(localStorage.getItem(STORAGE_KEY))
  } catch {
    return 'system'
  }
}

/** The theme on `<html data-theme>`, so the tokens in styles.css switch with it. */
export const useTheme = create<ThemeState>((set, get) => {
  const resolveAndApply = (preference: ThemePreference): Theme => {
    const theme = resolveTheme(preference, systemQuery().matches)
    document.documentElement.dataset.theme = theme
    return theme
  }
  const apply = (preference: ThemePreference) => set({ preference, theme: resolveAndApply(preference) })
  const preference = readStored()
  const theme = resolveAndApply(preference)
  systemQuery().addEventListener('change', () => apply(get().preference))
  // The update card is its own page; it follows the main page's toggle.
  window.addEventListener('storage', (event) => {
    if (event.key === STORAGE_KEY || event.key === null) apply(readStored())
  })
  return {
    preference,
    theme,
    toggle() {
      const next = toggleTheme(get().preference, systemQuery().matches)
      try {
        if (next === 'system') localStorage.removeItem(STORAGE_KEY)
        else localStorage.setItem(STORAGE_KEY, next)
      } catch {
        // Storage off: the choice lasts until restart.
      }
      apply(next)
    },
  }
})
