import { ArrowLeft } from 'lucide-react'

import { api } from '@/lib/api'
import { formatDate, formatDays, formatPercent } from '@/lib/format'
import { useApi } from '@/lib/use-api'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { EmptyState, ErrorState, LoadingState } from '@/components/states'
import { PageHeading } from '@/components/page-heading'
import { SourceBadge, StatCard, StatusBadge } from '@/components/stats'

export function PersonDetail({ email, onBack }: { email: string; onBack: () => void }) {
  const state = useApi(() => api.person(email))

  return (
    <div className="space-y-6">
      <Button variant="ghost" size="sm" onClick={onBack}>
        <ArrowLeft />
        Back
      </Button>

      {state.loading ? <LoadingState label="Loading person" /> : null}
      {state.error ? <ErrorState message={state.error} /> : null}

      {state.data ? (
        <>
          <PageHeading
            title={state.data.person.name}
            subtitle={[
              state.data.person.title,
              state.data.person.team || 'No team',
              state.data.person.manager_email ? `Reports to ${state.data.person.manager_email}` : null,
            ]
              .filter(Boolean)
              .join(' · ')}
          />

          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <StatCard
              label="Completion"
              value={formatPercent(state.data.stats.completion_rate)}
              hint={`${state.data.stats.completed} of ${state.data.stats.assigned} assigned`}
            />
            <StatCard label="Completed" value={String(state.data.stats.completed)} />
            <StatCard
              label="Overdue"
              value={String(state.data.stats.overdue)}
              tone={state.data.stats.overdue > 0 ? 'warning' : 'default'}
            />
            <StatCard label="Median time to complete" value={formatDays(state.data.stats.median_days_to_complete)} />
          </div>

          {state.data.assignments.length === 0 ? (
            <EmptyState title="Nothing assigned" description="No trainings or live sessions are assigned to this person." />
          ) : (
            <Card>
              <CardContent className="p-0">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Training</TableHead>
                      <TableHead>Source</TableHead>
                      <TableHead>Assigned</TableHead>
                      <TableHead>Due</TableHead>
                      <TableHead>Completed</TableHead>
                      <TableHead>Time to complete</TableHead>
                      <TableHead>Status</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {state.data.assignments.map((assignment) => (
                      <TableRow key={`${assignment.source}:${assignment.external_id}`}>
                        <TableCell>
                          <div className="font-medium">{assignment.title}</div>
                          <div className="text-xs text-muted-foreground capitalize">{assignment.kind.replace('_', ' ')}</div>
                        </TableCell>
                        <TableCell>
                          <SourceBadge source={assignment.source} />
                        </TableCell>
                        <TableCell className="tabular-nums">{formatDate(assignment.assigned_at)}</TableCell>
                        <TableCell className="tabular-nums">{formatDate(assignment.due_at)}</TableCell>
                        <TableCell className="tabular-nums">{formatDate(assignment.completed_at)}</TableCell>
                        <TableCell className="tabular-nums">{formatDays(assignment.days_to_complete)}</TableCell>
                        <TableCell>
                          <StatusBadge status={assignment.status} />
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          )}
        </>
      ) : null}
    </div>
  )
}
