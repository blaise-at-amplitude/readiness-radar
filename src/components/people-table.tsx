import type { PersonRow } from '@/lib/api'
import { formatDays } from '@/lib/format'
import { Badge } from '@/components/ui/badge'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { CompletionBar } from '@/components/stats'

const RELATIONSHIP_LABELS: Record<PersonRow['relationship'], string | null> = {
  self: 'You',
  direct_report: 'Direct report',
  other: null,
}

export function PeopleTable({
  rows,
  onSelect,
  isClickable = () => true,
  showRank = false,
}: {
  rows: PersonRow[]
  onSelect?: (email: string) => void
  isClickable?: (row: PersonRow) => boolean
  showRank?: boolean
}) {
  return (
    <Table>
      <TableHeader>
        <TableRow>
          {showRank ? <TableHead className="w-12">#</TableHead> : null}
          <TableHead>Person</TableHead>
          <TableHead>Team</TableHead>
          <TableHead>Completion</TableHead>
          <TableHead className="text-right">Completed</TableHead>
          <TableHead className="text-right">Overdue</TableHead>
          <TableHead className="text-right">Median time to complete</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((row, index) => {
          const clickable = Boolean(onSelect) && isClickable(row)
          const relationship = RELATIONSHIP_LABELS[row.relationship]
          return (
            <TableRow key={row.email}>
              {showRank ? <TableCell className="tabular-nums text-muted-foreground">{index + 1}</TableCell> : null}
              <TableCell>
                <div className="flex flex-col gap-0.5">
                  {clickable ? (
                    <button
                      type="button"
                      onClick={() => onSelect?.(row.email)}
                      className="w-fit text-left font-medium text-foreground underline-offset-4 hover:underline"
                    >
                      {row.name}
                    </button>
                  ) : (
                    <span className="font-medium">{row.name}</span>
                  )}
                  <span className="flex items-center gap-2 text-xs text-muted-foreground">
                    {row.title}
                    {relationship ? <Badge variant="secondary">{relationship}</Badge> : null}
                  </span>
                </div>
              </TableCell>
              <TableCell className="text-muted-foreground">{row.team || 'Unassigned'}</TableCell>
              <TableCell>
                {row.stats.assigned ? (
                  <CompletionBar rate={row.stats.completion_rate} />
                ) : (
                  <span className="text-sm text-muted-foreground">Nothing assigned</span>
                )}
              </TableCell>
              <TableCell className="text-right tabular-nums">
                {row.stats.completed} / {row.stats.assigned}
              </TableCell>
              <TableCell
                className={
                  row.stats.overdue > 0 ? 'text-right font-medium tabular-nums text-red-700 dark:text-red-400' : 'text-right tabular-nums'
                }
              >
                {row.stats.overdue}
              </TableCell>
              <TableCell className="text-right tabular-nums">{formatDays(row.stats.median_days_to_complete)}</TableCell>
            </TableRow>
          )
        })}
      </TableBody>
    </Table>
  )
}
