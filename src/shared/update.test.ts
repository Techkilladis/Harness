import { describe, expect, it } from 'vitest'
import { isNewerVersion, notesSince } from './update'

const NOTES = '## v0.1.10\n\n- Ten\n\n## v0.1.9\n\n- Nine\n\n## v0.1.2\n\n- Two\n'

describe('isNewerVersion', () => {
  it('compares numerically, not as text', () => {
    expect(isNewerVersion('0.1.10', '0.1.9')).toBe(true)
    expect(isNewerVersion('0.1.9', '0.1.10')).toBe(false)
    expect(isNewerVersion('1.0.0', '1.0.0')).toBe(false)
    expect(isNewerVersion('1.0.0', '0.9.9')).toBe(true)
  })
})

describe('notesSince', () => {
  it('shows a single newer release without its heading', () => {
    expect(notesSince(NOTES, '0.1.9')).toBe('- Ten')
  })

  it('shows every release that was skipped', () => {
    expect(notesSince(NOTES, '0.1.2')).toBe('## v0.1.10\n\n- Ten\n\n## v0.1.9\n\n- Nine')
  })

  it('falls back to the whole text when it has no version headings', () => {
    expect(notesSince('- Fixes\n', '0.1.0')).toBe('- Fixes')
  })
})
