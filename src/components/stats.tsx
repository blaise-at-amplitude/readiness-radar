import type { AssignmentStatus } from '@/lib/api'
import { cn } from '@/lib/utils'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent } from '@/components/ui/card'
import { SOURCE_LABELS } from '@/lib/format'

export function StatCard({
  label,
  value,
  hint,
  tone = 'default',
}: {
  label: string
  value: string
  hint?: string
  tone?: 'default' | 'warning'
}) {
  return (
    <Card size="sm">
      <CardContent className="space-y-1">
        <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">{label}</p>
        <p
          className={cn(
            'text-2xl font-semibold tabular-nums',
            tone === 'warning' && 'text-amber-700 dark:text-amber-400',
          )}
        >
          {value}
        </p>
        {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
      </CardContent>
    </Card>
  )
}

export function CompletionBar({ rate }: { rate: number | null }) {
  const width = rate === null ? 0 : Math.round(rate * 100)
  return (
    <div className="flex items-center gap-3">
      <div className="h-2 w-28 overflow-hidden rounded-full bg-muted" aria-hidden="true">
        <div className="h-full rounded-full bg-primary transition-all" style={{ width: `${width}%` }} />
      </div>
      <span className="w-10 text-sm tabular-nums text-muted-foreground">
        {rate === null ? '—' : `${width}%`}
      </span>
    </div>
  )
}

const STATUS_STYLES: Record<AssignmentStatus, string> = {
  completed: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300',
  overdue: 'bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300',
  open: 'bg-muted text-muted-foreground',
}

const STATUS_LABELS: Record<AssignmentStatus, string> = {
  completed: 'Completed',
  overdue: 'Overdue',
  open: 'Open',
}

export function StatusBadge({ status }: { status: AssignmentStatus }) {
  return <Badge className={cn('border-transparent', STATUS_STYLES[status])}>{STATUS_LABELS[status]}</Badge>
}

export function SourceBadge({ source }: { source: string }) {
  return <Badge variant="outline">{SOURCE_LABELS[source] ?? source}</Badge>
}
