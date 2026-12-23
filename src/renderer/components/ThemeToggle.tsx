import { Moon, Sun } from 'lucide-react'
import { useTheme } from '../theme-store'

/** Flips light/dark; flipping back to what Windows shows follows Windows again. */
export function ThemeToggle({ className }: { className?: string }) {
  const theme = useTheme((s) => s.theme)
  const preference = useTheme((s) => s.preference)
  const toggle = useTheme((s) => s.toggle)
  const next = theme === 'dark' ? 'light' : 'dark'
  return (
    <button
      type="button"
      className={className}
      aria-label={`Switch to ${next} theme`}
      title={`Switch to ${next} theme${preference === 'system' ? ' (now following Windows)' : ''}`}
      onClick={toggle}
    >
      {theme === 'dark' ? <Sun aria-hidden="true" /> : <Moon aria-hidden="true" />}
    </button>
  )
}
