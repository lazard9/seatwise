import { useEffect, useRef } from 'react'

import { Button } from './Button'

interface ConfirmActionProps {
  /** Names the group for screen readers, e.g. "Cancel Jazz Night?". */
  label: string
  question: string
  confirmLabel: string
  keepLabel?: string
  busy: boolean
  onConfirm: () => void
  onKeep: () => void
}

/** An inline question before an action that cannot be undone. Focus lands on the safe choice. */
export function ConfirmAction({
  label,
  question,
  confirmLabel,
  keepLabel = 'Keep it',
  busy,
  onConfirm,
  onKeep,
}: ConfirmActionProps) {
  const keepRef = useRef<HTMLButtonElement>(null)
  useEffect(() => keepRef.current?.focus(), [])

  return (
    <div role="group" aria-label={label} className="grid gap-2">
      <p className="text-small">{question}</p>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
        <Button ref={keepRef} variant="text" disabled={busy} onClick={onKeep}>
          {keepLabel}
        </Button>
        <Button disabled={busy} onClick={onConfirm}>
          {confirmLabel}
        </Button>
      </div>
    </div>
  )
}
