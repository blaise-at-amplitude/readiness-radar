import type { Me } from '@/lib/api'
import { api } from '@/lib/api'
import { aggregate, formatPercent, pluralize } from '@/lib/format'
import { useApi } from '@/lib/use-api'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { EmptyState, ErrorState, LoadingState } from '@/components/states'
import { PageHeading } from '@/components/page-heading'
import { PeopleTable } from '@/components/people-table'
import { StatCard } from '@/components/stats'

export function Overview({ me, onSelect }: { me: Me; onSelect: (email: string) => void }) {
  const state = useApi(api.dashboard)

  if (state.loading) return <LoadingState label="Loading readiness" />
  if (state.error || !state.data) {
    return <ErrorState message={state.error ?? 'No data returned.'} onRetry={() => window.location.reload()} />
  }

  const { scope, people } = state.data
  const totals = aggregate(people.map((person) => person.stats))
  const reports = pluralize(me.direct_report_count, 'direct report')

  const heading = {
    self: { title: 'Your readiness', subtitle: 'Your assigned trainings and live sessions.' },
    team: { title: 'Your team', subtitle: `You and ${reports}.` },
    company: { title: 'Company readiness', subtitle: `Everyone in the people directory (${people.length}).` },
  }[scope]

  if (people.length === 0) {
    return (
      <div className="space-y-6">
        <PageHeading title={heading.title} subtitle={heading.subtitle} />
        <EmptyState
          title="No one to show yet"
          description="Ask an admin to import the HRIS directory so reporting lines and assignments can appear here."
        />
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <PageHeading title={heading.title} subtitle={heading.subtitle} />

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <StatCard
          label="Completion"
          value={formatPercent(totals.completion_rate)}
          hint={`${totals.completed} of ${totals.assigned} assigned`}
        />
        <StatCard label="Completed" value={String(totals.completed)} />
        <StatCard
          label="Overdue"
          value={String(totals.overdue)}
          tone={totals.overdue > 0 ? 'warning' : 'default'}
          hint={totals.overdue > 0 ? 'Past due and not yet complete' : 'Nothing past due'}
        />
        <StatCard label="People" value={String(people.length)} />
      </div>

      <Card>
        <CardHeader>
          <CardTitle>People</CardTitle>
          <CardDescription>Select a person to see each assignment and when it was completed.</CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          <PeopleTable rows={people} onSelect={onSelect} />
        </CardContent>
      </Card>
    </div>
  )
}
