import type { Stats } from './api'

const dateFormatter = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
  timeZone: 'UTC',
})

export const SOURCE_LABELS: Record<string, string> = {
  yoodli: 'Yoodli',
  spekit: 'Spekit',
  zoom: 'Zoom',
}

export function formatDate(iso: string | null): string {
  return iso ? dateFormatter.format(new Date(iso)) : '—'
}

export function formatPercent(rate: number | null): string {
  return rate === null ? '—' : `${Math.round(rate * 100)}%`
}

export function formatDays(days: number | null): string {
  if (days === null) {
    return '—'
  }
  return `${days} day${days === 1 ? '' : 's'}`
}

export function pluralize(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`
}

export function aggregate(stats: Stats[]): Stats {
  const totals = stats.reduce(
    (sum, item) => ({
      assigned: sum.assigned + item.assigned,
      completed: sum.completed + item.completed,
      overdue: sum.overdue + item.overdue,
    }),
    { assigned: 0, completed: 0, overdue: 0 },
  )
  return {
    ...totals,
    completion_rate: totals.assigned ? totals.completed / totals.assigned : null,
    median_days_to_complete: null,
  }
}
