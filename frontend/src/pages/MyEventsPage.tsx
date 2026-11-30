import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { getRouteApi, Link } from '@tanstack/react-router'
import { useEffect, useRef, useState } from 'react'

import { cancelEvent, eventsKeys, listEvents, publishEvent } from '../api/events'
import type { EventItem, EventStatus } from '../api/types'
import { Button } from '../components/ui/Button'
import { FormError } from '../components/ui/FormError'
import { useAuthStore } from '../store/auth'
import { apiErrorMessage } from '../utils/apiErrors'
import { formatEventStart } from '../utils/format'
import { canChangeEvent } from '../utils/permissions'

const route = getRouteApi('/organizer/events/')

const PAGE_SIZE = 20

const STATUS_LABELS: Record<EventStatus, string> = {
  draft: 'Draft',
  published: 'Published',
  cancelled: 'Cancelled',
}

const tabClass = 'text-small text-ink no-underline hover:underline hover:underline-offset-4'
const currentTab = 'underline underline-offset-[0.35em]'

/** The caller's own events in every status, upcoming or past. */
export function MyEventsPage() {
  const { when = 'upcoming', page = 1 } = route.useSearch()
  const params = { mine: true, when, page, page_size: PAGE_SIZE }
  const query = useQuery({
    queryKey: eventsKeys.list(params),
    queryFn: () => listEvents(params),
    placeholderData: keepPreviousData,
  })
  const totalPages = query.data ? Math.max(1, Math.ceil(query.data.total / PAGE_SIZE)) : 1

  return (
    <section className="grid gap-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <h1 className="display text-title">My events</h1>
        <Link
          to="/organizer/events/new"
          className="bg-ink px-4 py-2 font-medium text-paper no-underline hover:bg-accent"
        >
          New event
        </Link>
      </div>

      <nav aria-label="Upcoming or past" className="flex gap-6 border-b border-rule pb-3">
        <Link
          from="/organizer/events/"
          search={{}}
          className={`${tabClass} ${when === 'upcoming' ? currentTab : ''}`}
          aria-current={when === 'upcoming' ? 'page' : undefined}
        >
          Upcoming
        </Link>
        <Link
          from="/organizer/events/"
          search={{ when: 'past' }}
          className={`${tabClass} ${when === 'past' ? currentTab : ''}`}
          aria-current={when === 'past' ? 'page' : undefined}
        >
          Past
        </Link>
      </nav>

      {query.isPending && <p className="eyebrow">Loading your events</p>}
      {query.isError && <FormError message={apiErrorMessage(query.error)} />}

      {query.data &&
        (query.data.items.length > 0 ? (
          <>
            <EventRows events={query.data.items} />
            <Pager page={page} totalPages={totalPages} />
          </>
        ) : (
          <p className="text-muted">
            {when === 'upcoming' ? 'You have no upcoming events.' : 'You have no past events.'}
          </p>
        ))}
    </section>
  )
}

function EventRows({ events }: { events: EventItem[] }) {
  const user = useAuthStore((state) => state.user)
  const queryClient = useQueryClient()
  const [confirming, setConfirming] = useState<string | null>(null)

  // Publishing or cancelling changes what the public lists, cities and tags show,
  // so every events query is refreshed, not only this list.
  const onSuccess = async () => {
    setConfirming(null)
    await queryClient.invalidateQueries({ queryKey: eventsKeys.all })
  }
  const publish = useMutation({ mutationFn: publishEvent, onSuccess })
  const cancel = useMutation({ mutationFn: cancelEvent, onSuccess })
  const busy = publish.isPending || cancel.isPending
  const error = publish.error ?? cancel.error

  return (
    <>
      <FormError message={error ? apiErrorMessage(error) : undefined} />
      <ul className="grid">
        {events.map((event) => (
          <li
            key={event.id}
            className="grid gap-3 border-b border-rule py-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center sm:gap-8"
          >
            <div className="grid min-w-0 gap-1">
              <p className="eyebrow flex flex-wrap gap-x-3">
                <span className={event.status === 'cancelled' ? 'text-accent' : ''}>
                  {STATUS_LABELS[event.status]}
                </span>
                <span>{formatEventStart(event.starts_at)}</span>
                <span>{event.city}</span>
              </p>
              <Link
                to="/events/$slug"
                params={{ slug: event.slug }}
                className="text-h3 font-semibold [overflow-wrap:anywhere] text-ink no-underline hover:underline hover:underline-offset-4"
              >
                {event.title}
              </Link>
              <p className="text-small text-muted tabular-nums">
                {event.seats_taken} of {event.capacity} seats taken
              </p>
            </div>

            {canChangeEvent(user, event) && event.status !== 'cancelled' && (
              <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
                {confirming === event.id ? (
                  <ConfirmCancel
                    title={event.title}
                    busy={busy}
                    onConfirm={() => cancel.mutate(event.id)}
                    onKeep={() => setConfirming(null)}
                  />
                ) : (
                  <>
                    <Link
                      to="/organizer/events/$id/edit"
                      params={{ id: event.id }}
                      aria-label={`Edit ${event.title}`}
                      className="text-small text-ink underline-offset-4 hover:underline"
                    >
                      Edit
                    </Link>
                    {event.status === 'draft' && (
                      <Button
                        variant="secondary"
                        disabled={busy}
                        onClick={() => publish.mutate(event.id)}
                        aria-label={`Publish ${event.title}`}
                      >
                        Publish
                      </Button>
                    )}
                    <Button
                      variant="text"
                      disabled={busy}
                      onClick={() => setConfirming(event.id)}
                      aria-label={`Cancel ${event.title}`}
                    >
                      Cancel event
                    </Button>
                  </>
                )}
              </div>
            )}
          </li>
        ))}
      </ul>
    </>
  )
}

interface ConfirmCancelProps {
  title: string
  busy: boolean
  onConfirm: () => void
  onKeep: () => void
}

/** Cancelling cannot be undone and cancels every reservation, so it asks first. */
function ConfirmCancel({ title, busy, onConfirm, onKeep }: ConfirmCancelProps) {
  const keepRef = useRef<HTMLButtonElement>(null)
  // Focus moves into the question, so a keyboard user lands on the safe choice.
  useEffect(() => keepRef.current?.focus(), [])

  return (
    <div role="group" aria-label={`Cancel ${title}?`} className="grid gap-2 sm:justify-items-end">
      <p className="text-small">Cancel this event? Its reservations are cancelled too.</p>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
        <Button ref={keepRef} variant="text" disabled={busy} onClick={onKeep}>
          Keep it
        </Button>
        <Button disabled={busy} onClick={onConfirm}>
          Yes, cancel event
        </Button>
      </div>
    </div>
  )
}

function Pager({ page, totalPages }: { page: number; totalPages: number }) {
  if (totalPages <= 1) {
    return null
  }
  const linkClass = 'font-medium text-accent underline'
  return (
    <nav aria-label="Pages" className="flex items-center gap-4 text-small">
      {page > 1 && (
        <Link
          from="/organizer/events/"
          search={(prev) => ({ ...prev, page: page - 1 })}
          className={linkClass}
        >
          Previous
        </Link>
      )}
      <span>
        Page {page} of {totalPages}
      </span>
      {page < totalPages && (
        <Link
          from="/organizer/events/"
          search={(prev) => ({ ...prev, page: page + 1 })}
          className={linkClass}
        >
          Next
        </Link>
      )}
    </nav>
  )
}
