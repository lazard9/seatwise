import { useEffect, useState } from 'react'

const MINUTE = 60 * 1000

/**
 * The current time, updated every minute. Rendering reads it instead of calling
 * `new Date()`, so a deadline that passes while the page is open shows as passed.
 */
export function useNow(): Date {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), MINUTE)
    return () => window.clearInterval(timer)
  }, [])
  return now
}
