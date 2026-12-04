import { useState, type FormEvent } from 'react'
import { Upload } from 'lucide-react'

import { api, errorMessage, type ImportReport } from '@/lib/api'
import { pluralize } from '@/lib/format'
import { PageHeading } from '@/components/page-heading'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card'

const MAX_SHOWN_ERRORS = 10

const IMPORTS = [
  {
    kind: 'hris',
    title: 'HRIS directory',
    description: 'Who works here and who they report to. Import this first, because the other files reference these people.',
    columns: 'email, name, title, team, manager_email',
    note: 'Re-importing updates people in place. Managers are matched by email.',
  },
  {
    kind: 'assignments',
    title: 'Yoodli and Spekit assignments',
    description: 'Each person assigned to a Yoodli or Spekit training, with its completion date.',
    columns: 'source (yoodli or spekit), external_id, title, kind, email, assigned_at, due_at, completed_at',
    note: 'Leave completed_at blank when the training is not finished.',
  },
  {
    kind: 'zoom',
    title: 'Zoom live session attendance',
    description: 'Everyone invited to a live training in Zoom. Attendance counts as completion.',
    columns: 'meeting_id, meeting_title, email, assigned_at, attended_at',
    note: 'Leave attended_at blank for invitees who did not attend.',
  },
]

function ImportCard({ kind, title, description, columns, note }: (typeof IMPORTS)[number]) {
  const [file, setFile] = useState<File | null>(null)
  const [busy, setBusy] = useState(false)
  const [report, setReport] = useState<ImportReport | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!file) return
    setBusy(true)
    setError(null)
    setReport(null)
    try {
      setReport(await api.importCsv(kind, file))
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <form id={`import-${kind}`} onSubmit={submit} className="space-y-3">
          <input
            type="file"
            accept=".csv,text/csv"
            aria-label={`${title} CSV file`}
            onChange={(event) => {
              setFile(event.target.files?.[0] ?? null)
              setReport(null)
              setError(null)
            }}
            className="block w-full text-sm file:mr-3 file:rounded-md file:border-0 file:bg-muted file:px-3 file:py-1.5 file:text-sm file:font-medium hover:file:bg-muted/70"
          />
          <Button type="submit" disabled={!file || busy}>
            <Upload />
            {busy ? 'Importing…' : 'Import CSV'}
          </Button>
        </form>

        <div className="space-y-1 text-xs text-muted-foreground">
          <p>
            <span className="font-medium text-foreground">Columns:</span> {columns}
          </p>
          <p>{note}</p>
        </div>

        {error ? (
          <Alert variant="destructive">
            <AlertTitle>Import failed</AlertTitle>
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        ) : null}

        {report ? <ImportResult report={report} /> : null}
      </CardContent>
      <CardFooter className="text-xs text-muted-foreground">
        Rows with errors are skipped and listed below. Everything else is saved.
      </CardFooter>
    </Card>
  )
}

function ImportResult({ report }: { report: ImportReport }) {
  const hasErrors = report.skipped > 0
  return (
    <Alert>
      <AlertTitle>
        Imported {report.imported} of {pluralize(report.rows, 'row')}
        {hasErrors ? `, skipped ${report.skipped}` : ''}
      </AlertTitle>
      {hasErrors ? (
        <AlertDescription>
          <ul className="mt-2 list-disc space-y-1 pl-5">
            {report.errors.slice(0, MAX_SHOWN_ERRORS).map((item) => (
              <li key={`${item.line}-${item.message}`}>
                Line {item.line}: {item.message}
              </li>
            ))}
          </ul>
          {report.skipped > MAX_SHOWN_ERRORS ? (
            <p className="mt-2">Showing the first {MAX_SHOWN_ERRORS} of {report.errors.length} errors.</p>
          ) : null}
        </AlertDescription>
      ) : null}
    </Alert>
  )
}

export function Imports() {
  return (
    <div className="space-y-6">
      <PageHeading
        title="Import data"
        subtitle="Upload CSV exports from each system. Imports are safe to repeat; existing records are updated, and completions are never removed."
      />
      <div className="grid gap-6 lg:grid-cols-3">
        {IMPORTS.map((item) => (
          <ImportCard key={item.kind} {...item} />
        ))}
      </div>
    </div>
  )
}
