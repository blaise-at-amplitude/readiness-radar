import type { Me, PersonRow } from '@/lib/api'
import { api } from '@/lib/api'
import { formatDays, formatPercent, SOURCE_LABELS } from '@/lib/format'
import { useApi } from '@/lib/use-api'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { EmptyState, ErrorState, LoadingState } from '@/components/states'
import { PageHeading } from '@/components/page-heading'
import { PeopleTable } from '@/components/people-table'
import { CompletionBar, StatCard } from '@/components/stats'

export function Benchmark({ me, onSelect }: { me: Me; onSelect: (email: string) => void }) {
  const state = useApi(api.benchmark)

  if (state.loading) return <LoadingState label="Loading benchmark" />
  if (state.error || !state.data) {
    return <ErrorState message={state.error ?? 'No data returned.'} onRetry={() => window.location.reload()} />
  }

  const { company, by_source, teams, people } = state.data
  const canOpen = (row: PersonRow) => me.role === 'admin' || row.relationship !== 'other'
  const sources = Object.entries(by_source)

  return (
    <div className="space-y-6">
      <PageHeading
        title="Company benchmark"
        subtitle="How the whole company is tracking against assigned readiness. Visible to managers and admins."
      />

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <StatCard
          label="Company completion"
          value={formatPercent(company.completion_rate)}
          hint={`${company.completed} of ${company.assigned} assigned`}
        />
        <StatCard label="Overdue" value={String(company.overdue)} tone={company.overdue > 0 ? 'warning' : 'default'} />
        <StatCard label="Median time to complete" value={formatDays(company.median_days_to_complete)} />
        <StatCard label="People" value={String(people.length)} />
      </div>

      {sources.length === 0 ? (
        <EmptyState title="No assignments yet" description="Benchmarks appear once Yoodli, Spekit, or Zoom data is imported." />
      ) : (
        <div className="grid gap-6 lg:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle>By source</CardTitle>
              <CardDescription>Completion across each training platform.</CardDescription>
            </CardHeader>
            <CardContent>
              <ul className="space-y-4">
                {sources.map(([source, stats]) => (
                  <li key={source} className="flex flex-wrap items-center justify-between gap-3">
                    <span className="font-medium">{SOURCE_LABELS[source] ?? source}</span>
                    <div className="flex items-center gap-4">
                      <CompletionBar rate={stats.completion_rate} />
                      <span className="text-sm text-muted-foreground tabular-nums">
                        {stats.completed} / {stats.assigned}
                      </span>
                    </div>
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Teams</CardTitle>
              <CardDescription>Ranked by completion rate.</CardDescription>
            </CardHeader>
            <CardContent className="p-0">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Team</TableHead>
                    <TableHead>Completion</TableHead>
                    <TableHead className="text-right">Overdue</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {teams.map((team) => (
                    <TableRow key={team.team}>
                      <TableCell>
                        <div className="font-medium">{team.team}</div>
                        <div className="text-xs text-muted-foreground">{team.headcount} people</div>
                      </TableCell>
                      <TableCell>
                        <CompletionBar rate={team.stats.completion_rate} />
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{team.stats.overdue}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </div>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Leaderboard</CardTitle>
          <CardDescription>
            Everyone in the company. You can open people in your reporting line
            {me.role === 'admin' ? ' and all people as an admin' : ''}.
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          <PeopleTable rows={people} onSelect={onSelect} isClickable={canOpen} showRank />
        </CardContent>
      </Card>
    </div>
  )
}
