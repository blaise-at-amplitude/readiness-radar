import { useEffect, useState } from 'react'
import { ChartColumn, Radar, Trophy, Upload } from 'lucide-react'

import { api, ApiError, errorMessage, getDevUser, setDevUser, type DevPeople, type Me } from '@/lib/api'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Benchmark } from '@/components/benchmark'
import { Imports } from '@/components/imports'
import { Overview } from '@/components/overview'
import { PersonDetail } from '@/components/person-detail'
import { ErrorState, LoadingState } from '@/components/states'
import { ThemeToggle } from '@/components/theme-toggle'
import { followSystemTheme } from '@/lib/theme'

type Tab = 'overview' | 'benchmark' | 'imports'

const ROLE_LABELS: Record<Me['role'], string> = {
  employee: 'Employee',
  manager: 'Manager',
  admin: 'Admin',
}

export default function App() {
  const [me, setMe] = useState<Me | null>(null)
  const [devPeople, setDevPeople] = useState<DevPeople | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [identityVersion, setIdentityVersion] = useState(0)
  const [tab, setTab] = useState<Tab>('overview')
  const [selectedEmail, setSelectedEmail] = useState<string | null>(null)

  useEffect(() => followSystemTheme(), [])

  useEffect(() => {
    let active = true

    async function load() {
      setLoading(true)
      setError(null)
      try {
        let people: DevPeople | null = null
        try {
          people = await api.devPeople()
        } catch (err) {
          if (!(err instanceof ApiError && err.status === 404)) throw err
        }
        if (people) {
          const stored = getDevUser()
          if (!stored || !people.people.some((person) => person.email === stored)) {
            setDevUser(people.default_email)
          }
        }
        const current = await api.me()
        if (!active) return
        setDevPeople(people)
        setMe(current)
      } catch (err) {
        if (active) {
          setMe(null)
          setError(errorMessage(err))
        }
      } finally {
        if (active) setLoading(false)
      }
    }

    void load()
    return () => {
      active = false
    }
  }, [identityVersion])

  function navigate(next: Tab) {
    setTab(next)
    setSelectedEmail(null)
  }

  function switchUser(email: string) {
    setDevUser(email)
    setTab('overview')
    setSelectedEmail(null)
    setIdentityVersion((version) => version + 1)
  }

  const navItems: { id: Tab; label: string; icon: typeof ChartColumn; visible: boolean }[] = [
    { id: 'overview', label: 'Readiness', icon: ChartColumn, visible: true },
    { id: 'benchmark', label: 'Benchmark', icon: Trophy, visible: Boolean(me?.can_view_benchmark) },
    { id: 'imports', label: 'Imports', icon: Upload, visible: Boolean(me?.can_import) },
  ]

  return (
    <div className="min-h-screen bg-background text-foreground">
      <header className="sticky top-0 z-10 border-b bg-background/90 backdrop-blur">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div className="flex items-center gap-3">
            <div className="rounded-lg bg-primary p-2 text-primary-foreground">
              <Radar className="size-4" />
            </div>
            <div className="leading-tight">
              <div className="font-semibold">Readiness Radar</div>
              <div className="text-xs text-muted-foreground">Training and live-session completion</div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {devPeople ? (
              <label className="flex items-center gap-2 text-xs text-muted-foreground">
                Viewing as
                <select
                  className="rounded-md border bg-background px-2 py-1 text-sm text-foreground"
                  value={getDevUser() ?? devPeople.default_email}
                  onChange={(event) => switchUser(event.target.value)}
                >
                  {devPeople.people.map((person) => (
                    <option key={person.email} value={person.email}>
                      {person.name}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
            <ThemeToggle />
            {me ? (
              <div className="flex items-center gap-2 text-sm">
                <span className="font-medium">{me.name}</span>
                <Badge variant="outline">{ROLE_LABELS[me.role]}</Badge>
              </div>
            ) : null}
          </div>
        </div>

        {me ? (
          <nav className="mx-auto flex max-w-6xl gap-1 px-4 pb-2">
            {navItems
              .filter((item) => item.visible)
              .map((item) => {
                const Icon = item.icon
                const active = tab === item.id && !selectedEmail
                return (
                  <Button
                    key={item.id}
                    variant={active ? 'secondary' : 'ghost'}
                    size="sm"
                    onClick={() => navigate(item.id)}
                    aria-current={active ? 'page' : undefined}
                  >
                    <Icon />
                    {item.label}
                  </Button>
                )
              })}
          </nav>
        ) : null}
      </header>

      <main className="mx-auto max-w-6xl px-4 py-6">
        {loading ? <LoadingState label="Signing in" /> : null}
        {!loading && (error || !me) ? (
          <ErrorState
            title="Readiness Radar is not available for this account"
            message={error ?? 'No account information was returned.'}
            onRetry={() => setIdentityVersion((version) => version + 1)}
          />
        ) : null}
        {me ? (
          <div key={identityVersion}>
            {selectedEmail ? (
              <PersonDetail key={selectedEmail} email={selectedEmail} onBack={() => setSelectedEmail(null)} />
            ) : null}
            {!selectedEmail && tab === 'overview' ? <Overview me={me} onSelect={setSelectedEmail} /> : null}
            {!selectedEmail && tab === 'benchmark' && me.can_view_benchmark ? (
              <Benchmark me={me} onSelect={setSelectedEmail} />
            ) : null}
            {!selectedEmail && tab === 'imports' && me.can_import ? <Imports /> : null}
          </div>
        ) : null}
      </main>
    </div>
  )
}
