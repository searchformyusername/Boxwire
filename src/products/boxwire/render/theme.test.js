import { beforeAll, describe, expect, it } from 'vitest'
import { THEMES, colorOf, paintOf } from './theme.js'
import { iconPath } from './icons.js'

describe('palette and icon lookups (regression: inherited names crashed the renderer)', () => {
  it('falls back to ink for unknown or inherited colour tokens', () => {
    for (const t of ['__proto__', 'constructor', 'toString', 'nope', undefined]) {
      expect(colorOf(t, THEMES.light)).toBe(colorOf('ink', THEMES.light))
      expect(() => paintOf({ color: t, fill: 'tint' }, THEMES.dark)).not.toThrow()
    }
  })
  it('returns no icon for unknown or inherited names', () => {
    for (const n of ['__proto__', 'constructor', 'toString', 'nope', undefined]) expect(iconPath(n)).toBeNull()
  })
})

describe('icon paths (regression: eight icons had a part drawn away from its place)', () => {
  beforeAll(() => { globalThis.Path2D ??= class Path2D {} })
  it.each([
    ['box', 'm3.3 7 8.7 5 8.7-5'], ['chart', 'm19 9-5 5-4-4-3 3'], ['cog', 'm11 13.73-4 6.93'], ['container', 'm10 14 11.9-6.9'],
    ['image', 'm21 15-3.086-3.086'], ['shield', 'm9 12 2 2 4-4'], ['split', 'm15 9 6-6'], ['webhook', 'm12 6 3.13 5.73'],
  ])('starts the parts of %s from the icon origin and keeps their steps relative', (name, part) => {
    expect(iconPath(name).d).toContain('M0 0' + part)
  })
})
