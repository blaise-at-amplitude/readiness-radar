import { useEffect, useState } from 'react'

import { errorMessage } from './api'

interface ApiState<T> {
  data: T | null
  error: string | null
  loading: boolean
}

export function useApi<T>(load: () => Promise<T>): ApiState<T> {
  const [state, setState] = useState<ApiState<T>>({ data: null, error: null, loading: true })

  useEffect(() => {
    let active = true
    load()
      .then((data) => {
        if (active) setState({ data, error: null, loading: false })
      })
      .catch((err: unknown) => {
        if (active) setState({ data: null, error: errorMessage(err), loading: false })
      })
    return () => {
      active = false
    }
    // Callers remount the component to refetch, so the request runs once per mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return state
}
