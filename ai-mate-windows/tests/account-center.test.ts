import { describe, expect, it } from 'vitest'
import { formatCredits, formatMoney, nearestExpiringPackage } from '../src/renderer/components/AccountCenter'

describe('account center formatting', () => {
  it('formats money and credit totals for readable account displays', () => {
    expect(formatMoney(12900)).toBe('¥129.00')
    expect(formatCredits(123456)).toBe('123,456')
    expect(formatCredits(0)).toBe('0')
  })

  it('selects the nearest active package without sorting the source array', () => {
    const packages = [
      { id: 1, totalAmount: 100, remainingAmount: 80, expireTime: '2026-12-01T00:00:00Z', status: 0 },
      { id: 2, totalAmount: 50, remainingAmount: 40, expireTime: '2026-11-01T00:00:00Z', status: 0 },
      { id: 3, totalAmount: 20, remainingAmount: 0, expireTime: '2026-10-01T00:00:00Z', status: 0 },
    ]
    expect(nearestExpiringPackage(packages)?.id).toBe(2)
    expect(packages.map((item) => item.id)).toEqual([1, 2, 3])
  })
})
