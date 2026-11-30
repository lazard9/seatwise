import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { getRouteApi, Link } from '@tanstack/react-router'
import { useState } from 'react'

import { eventsKeys } from '../api/events'
import { cancelReservation, listMyReservations, reservationsKeys } from '../api/reservations'
import type { MyReservation } from '../api/types'
import { Button } from '../components/ui/Button'
import { ConfirmAction } from '../components/ui/ConfirmAction'
import { FormError } from '../components/ui/FormError'
import { Pager } from '../components/ui/Pager'
import { useNow } from '../hooks/useNow'
import { apiErrorMessage } from '../utils/apiErrors'
import { cancellationDeadline, formatEventStart } from '../utils/format'

const route = getRouteApi('/me/reservations')

const PAGE_SIZE = 20

const tabClass = 'text-small text-ink no-underline hover:underline hover:underline-offset-4'
const currentTab = 'underline underline-offset-[0.35em]'

/** The caller's reservations, upcoming or past, cancelled ones included. */
export function MyReservationsPage() {
  const { when = 'upcoming', page = 1 } = route.useSearch()
  const params = { when, page, page_size: PAGE_SIZE }
  const query = useQuery({
    queryKey: reservationsKeys.mine(params),
    queryFn: () => listMyReservations(params),
    placeholderData: keepPreviousData,
  })
  const totalPages = query.data ? Math.max(1, Math.ceil(query.data.total / PAGE_SIZE)) : 1

  return (
    <section className="grid gap-6">
      <h1 className="display text-title">My reservations</h1>

      <nav aria-label="Upcoming or past" className="flex gap-6 border-b border-rule pb-3">
        <Link
          from="/me/reservations"
          search={{}}
          className={`${tabClass} ${when === 'upcoming' ? currentTab : ''}`}
          aria-current={when === 'upcoming' ? 'page' : undefined}
        >
          Upcoming
        </Link>
        <Link
          from="/me/reservations"
          search={{ when: 'past' }}
          className={`${tabClass} ${when === 'past' ? currentTab : ''}`}
          aria-current={when === 'past' ? 'page' : undefined}
        >
          Past
        </Link>
      </nav>

      {query.isPending && <p className="eyebrow">Loading your reservations</p>}
      {query.isError && <FormError message={apiErrorMessage(query.error)} />}

      {query.data &&
        (query.data.items.length > 0 ? (
          <>
            <ReservationRows reservations={query.data.items} />
            <Pager page={page} totalPages={totalPages} />
          </>
        ) : (
          <div className="grid justify-items-start gap-3">
            <p className="text-muted">
              {when === 'upcoming'
                ? 'You have no upcoming reservations.'
                : 'You have no past reservations.'}
            </p>
            {when === 'upcoming' && (
              <Link to="/" className="text-accent underline underline-offset-4">
                Find an event
              </Link>
            )}
          </div>
        ))}
    </section>
  )
}

function statusLabel(reservation: MyReservation): string {
  if (reservation.status === 'confirmed') {
    return 'Confirmed'
  }
  return reservation.cancelled_by === 'organizer' ? 'Cancelled by the organizer' : 'Cancelled'
}

function ReservationRows({ reservations }: { reservations: MyReservation[] }) {
  const queryClient = useQueryClient()
  const [confirming, setConfirming] = useState<string | null>(null)
  const cancel = useMutation({
    mutationFn: cancelReservation,
    onSuccess: async () => {
      setConfirming(null)
      // The seats go back to the event, so its page and the lists change too.
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: reservationsKeys.all }),
        queryClient.invalidateQueries({ queryKey: eventsKeys.all }),
      ])
    },
  })
  const now = useNow()

  return (
    <>
      <FormError message={cancel.isError ? apiErrorMessage(cancel.error) : undefined} />
      <ul className="grid">
        {reservations.map((reservation) => {
          const { event } = reservation
          const deadline = cancellationDeadline(event.starts_at, event.cancellation_hours)
          const open = reservation.status === 'confirmed' && event.status === 'published'
          const seats = reservation.seats === 1 ? '1 seat' : `${reservation.seats} seats`
          return (
            <li
              key={reservation.id}
              className="grid gap-3 border-b border-rule py-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center sm:gap-8"
            >
              <div className="grid min-w-0 gap-1">
                <p className="eyebrow flex flex-wrap gap-x-3">
                  <span className={reservation.status === 'cancelled' ? 'text-accent' : ''}>
                    {statusLabel(reservation)}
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
                <p className="text-small text-muted">
                  {seats} · {event.venue}
                </p>
              </div>

              {open && !event.is_past && (
                <div className="grid justify-items-start gap-1 sm:justify-items-end">
                  {deadline <= now ? (
                    <p className="text-small text-muted">Cancellation closed</p>
                  ) : confirming === reservation.id ? (
                    <ConfirmAction
                      label={`Cancel your reservation for ${event.title}?`}
                      question="Cancel this reservation? The seats go back on sale."
                      confirmLabel="Yes, cancel reservation"
                      busy={cancel.isPending}
                      onConfirm={() => cancel.mutate(reservation.id)}
                      onKeep={() => setConfirming(null)}
                    />
                  ) : (
                    <>
                      <Button
                        variant="text"
                        disabled={cancel.isPending}
                        onClick={() => setConfirming(reservation.id)}
                        aria-label={`Cancel reservation for ${event.title}`}
                      >
                        Cancel reservation
                      </Button>
                      <p className="text-label text-muted">
                        Until {formatEventStart(deadline.toISOString())}
                      </p>
                    </>
                  )}
                </div>
              )}
            </li>
          )
        })}
      </ul>
    </>
  )
}
