/** Follow Windows, or the side the user toggled to. */
export type ThemePreference = 'system' | 'light' | 'dark'
export type Theme = 'light' | 'dark'

export function resolveTheme(preference: ThemePreference, systemDark: boolean): Theme {
  if (preference !== 'system') return preference
  return systemDark ? 'dark' : 'light'
}

/** Flips the theme showing; landing on the one Windows shows means following Windows again. */
export function toggleTheme(preference: ThemePreference, systemDark: boolean): ThemePreference {
  const next: Theme = resolveTheme(preference, systemDark) === 'dark' ? 'light' : 'dark'
  return next === resolveTheme('system', systemDark) ? 'system' : next
}

export function parseThemePreference(stored: string | null): ThemePreference {
  return stored === 'light' || stored === 'dark' ? stored : 'system'
}
