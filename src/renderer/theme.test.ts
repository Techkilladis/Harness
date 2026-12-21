import { describe, expect, it } from 'vitest'
import { parseThemePreference, resolveTheme, toggleTheme } from './theme'

describe('theme', () => {
  it('follows Windows until the user picks a side', () => {
    expect(resolveTheme('system', true)).toBe('dark')
    expect(resolveTheme('system', false)).toBe('light')
    expect(resolveTheme('light', true)).toBe('light')
    expect(resolveTheme('dark', false)).toBe('dark')
  })

  it('toggles to the other theme than the one showing', () => {
    expect(toggleTheme('system', true)).toBe('light')
    expect(toggleTheme('system', false)).toBe('dark')
  })

  it('toggling back to what Windows shows follows Windows again', () => {
    expect(toggleTheme('light', true)).toBe('system')
    expect(toggleTheme('dark', false)).toBe('system')
  })

  it('reads a stored preference, falling back to following Windows', () => {
    expect(parseThemePreference('dark')).toBe('dark')
    expect(parseThemePreference('light')).toBe('light')
    expect(parseThemePreference(null)).toBe('system')
    expect(parseThemePreference('purple')).toBe('system')
  })
})
