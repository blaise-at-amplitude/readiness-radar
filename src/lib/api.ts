export type Role = 'employee' | 'manager' | 'admin'

export interface Me {
  email: string
  name: string
  role: Role
  direct_report_count: number
  can_view_benchmark: boolean
  can_import: boolean
}

export interface Stats {
  assigned: number
  completed: number
  overdue: number
  completion_rate: number | null
  median_days_to_complete: number | null
}

export interface Person {
  email: string
  name: string
  title: string
  team: string
  manager_email: string | null
}

export type Relationship = 'self' | 'direct_report' | 'other'

export interface PersonRow extends Person {
  relationship: Relationship
  stats: Stats
}

export interface Dashboard {
  generated_at: string
  scope: 'self' | 'team' | 'company'
  people: PersonRow[]
}

export interface TeamStats {
  team: string
  headcount: number
  stats: Stats
}

export interface Benchmark {
  generated_at: string
  company: Stats
  by_source: Record<string, Stats>
  teams: TeamStats[]
  people: PersonRow[]
}

export type AssignmentStatus = 'completed' | 'overdue' | 'open'

export interface Assignment {
  source: string
  external_id: string
  title: string
  kind: string
  assigned_at: string
  due_at: string | null
  completed_at: string | null
  status: AssignmentStatus
  days_to_complete: number | null
}

export interface PersonDetail {
  person: Person
  stats: Stats
  assignments: Assignment[]
}

export interface DevPeople {
  default_email: string
  people: { email: string; name: string; title: string }[]
}

export interface RowError {
  line: number
  message: string
}

export interface ImportReport {
  kind: string
  rows: number
  imported: number
  skipped: number
  errors: RowError[]
  warnings: RowError[]
}

export interface WorkdayStatus {
  configured: boolean
  missing: string[]
  root_email: string | null
  depth: 'all' | 'direct'
}

export interface WorkdaySync {
  fetched: number
  unreadable_rows: number
  selected: number
  imported: number
  skipped: number
  errors: RowError[]
}

export class ApiError extends Error {
  readonly status: number

  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

const DEV_USER_KEY = 'radar.devUser'

export function getDevUser(): string | null {
  return localStorage.getItem(DEV_USER_KEY)
}

export function setDevUser(email: string): void {
  localStorage.setItem(DEV_USER_KEY, email)
}

export function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : 'Something went wrong.'
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers)
  const devUser = getDevUser()
  if (devUser) {
    headers.set('x-radar-view-as', devUser)
  }
  if (init.method && init.method !== 'GET') {
    headers.set('x-radar-request', '1')
  }
  const response = await fetch(`/api${path}`, { ...init, headers })
  if (!response.ok) {
    let detail = response.statusText || 'Request failed'
    try {
      const body = (await response.json()) as { detail?: unknown }
      if (typeof body.detail === 'string') {
        detail = body.detail
      }
    } catch {
      // The error body is not JSON; keep the status text.
    }
    throw new ApiError(response.status, detail)
  }
  return (await response.json()) as T
}

export const api = {
  devPeople: () => request<DevPeople>('/dev/people'),
  me: () => request<Me>('/me'),
  dashboard: () => request<Dashboard>('/dashboard'),
  benchmark: () => request<Benchmark>('/benchmark'),
  person: (email: string) => request<PersonDetail>(`/people/${encodeURIComponent(email)}`),
  workdayStatus: () => request<WorkdayStatus>('/workday/status'),
  workdaySync: () => request<WorkdaySync>('/workday/sync', { method: 'POST' }),
  importCsv: (kind: string, file: File) => {
    const body = new FormData()
    body.append('file', file)
    return request<ImportReport>(`/imports/${kind}`, { method: 'POST', body })
  },
}
