import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { getRouteApi, Link } from '@tanstack/react-router'

import { eventsKeys, getEvent } from '../api/events'
import { listEventReservations, reservationsKeys } from '../api/reservations'
import type { EventDetail, EventReservation, ReservationStatus } from '../api/types'
import { FormError } from '../components/ui/FormError'
import { Pager } from '../components/ui/Pager'
import { apiErrorCode, apiErrorMessage } from '../utils/apiErrors'
import { formatEventStart } from '../utils/format'

const route = getRouteApi('/organizer/events/$id/reservations')

const PAGE_SIZE = 50

const tabClass = 'text-small text-ink no-underline hover:underline hover:underline-offset-4'
const currentTab = 'underline underline-offset-[0.35em]'

const FILTERS: { label: string; status: ReservationStatus | undefined }[] = [
  { label: 'All', status: undefined },
  { label: 'Confirmed', status: 'confirmed' },
  { label: 'Cancelled', status: 'cancelled' },
]

const CANCELLED_BY = {
  user: 'Cancelled',
  organizer: 'Cancelled with the event',
  system: 'Cancelled',
} as const

/** Who reserved one event, for its organizer and admins. */
export function EventReservationsPage() {
  const { id } = route.useParams()
  const event = useQuery({ queryKey: eventsKeys.detail(id), queryFn: () => getEvent(id) })

  if (event.isPending) {
    return <p className="eyebrow">Loading event</p>
  }
  if (event.isError) {
    return (
      <section className="grid justify-items-start gap-3">
        <h1 className="display text-title">
          {apiErrorCode(event.error) === 'EVENT_NOT_FOUND' ? 'Event not found' : 'Reservations'}
        </h1>
        <FormError message={apiErrorMessage(event.error)} />
        <Link to="/organizer/events" className="text-accent underline underline-offset-4">
          Back to my events
        </Link>
      </section>
    )
  }
  return <Reservations event={event.data} />
}

function Reservations({ event }: { event: EventDetail }) {
  const { status, page = 1 } = route.useSearch()
  const params = { status, page, page_size: PAGE_SIZE }
  const query = useQuery({
    queryKey: reservationsKeys.forEvent(event.id, params),
    queryFn: () => listEventReservations(event.id, params),
    placeholderData: keepPreviousData,
  })
  const totalPages = query.data ? Math.max(1, Math.ceil(query.data.total / PAGE_SIZE)) : 1

  return (
    <section className="grid gap-6">
      <div className="grid gap-2">
        <p className="eyebrow flex flex-wrap gap-x-3">
          <span>Reservations</span>
          <span>{formatEventStart(event.starts_at)}</span>
        </p>
        <h1 className="display text-title [overflow-wrap:anywhere]">
          <Link
            to="/events/$slug"
            params={{ slug: event.slug }}
            className="text-ink no-underline hover:underline hover:underline-offset-4"
          >
            {event.title}
          </Link>
        </h1>
        <p className="text-muted tabular-nums">
          {event.seats_taken} of {event.capacity} seats taken
        </p>
      </div>

      <nav aria-label="Filter by status" className="flex gap-6 border-b border-rule pb-3">
        {FILTERS.map((filter) => (
          <Link
            key={filter.label}
            to="."
            search={filter.status ? { status: filter.status } : {}}
            className={`${tabClass} ${status === filter.status ? currentTab : ''}`}
            aria-current={status === filter.status ? 'page' : undefined}
          >
            {filter.label}
          </Link>
        ))}
      </nav>

      {query.isPending && <p className="eyebrow">Loading reservations</p>}
      {query.isError && (
        <FormError
          message={
            apiErrorCode(query.error) === 'NOT_EVENT_OWNER'
              ? 'Only the organizer of this event and admins can see its reservations.'
              : apiErrorMessage(query.error)
          }
        />
      )}

      {query.data &&
        (query.data.items.length > 0 ? (
          <>
            <p className="text-small text-muted" aria-live="polite">
              {query.data.total === 1 ? '1 reservation' : `${query.data.total} reservations`}
            </p>
            <ReservationRows reservations={query.data.items} />
            <Pager page={page} totalPages={totalPages} />
          </>
        ) : (
          <p className="text-muted">No reservations yet.</p>
        ))}

      <Link to="/organizer/events" className="text-small text-ink underline underline-offset-4">
        Back to my events
      </Link>
    </section>
  )
}

function ReservationRows({ reservations }: { reservations: EventReservation[] }) {
  return (
    <ul className="grid">
      {reservations.map((reservation) => (
        <li
          key={reservation.id}
          className="grid gap-1 border-b border-rule py-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,2fr)_5rem_minmax(0,1.5fr)] sm:items-baseline sm:gap-6"
        >
          <span className="font-medium [overflow-wrap:anywhere]">{reservation.user.display_name}</span>
          <a
            href={`mailto:${reservation.user.email}`}
            className="text-small text-ink [overflow-wrap:anywhere] underline decoration-rule underline-offset-4"
          >
            {reservation.user.email}
          </a>
          <span className="text-small tabular-nums">
            {reservation.seats === 1 ? '1 seat' : `${reservation.seats} seats`}
          </span>
          <span
            className={`eyebrow ${reservation.status === 'cancelled' ? 'text-accent' : ''}`}
          >
            {reservation.status === 'confirmed'
              ? `Reserved ${formatEventStart(reservation.created_at)}`
              : CANCELLED_BY[reservation.cancelled_by ?? 'user']}
          </span>
        </li>
      ))}
    </ul>
  )
}
