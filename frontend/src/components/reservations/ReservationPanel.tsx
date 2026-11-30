import { zodResolver } from '@hookform/resolvers/zod'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { useId, useState } from 'react'
import { useForm } from 'react-hook-form'

import { eventsKeys } from '../../api/events'
import { cancelReservation, reservationsKeys, reserveSeats } from '../../api/reservations'
import type { EventDetail, MyReservationRef } from '../../api/types'
import { useNow } from '../../hooks/useNow'
import { useAuthStore } from '../../store/auth'
import { apiErrorMessage } from '../../utils/apiErrors'
import { cancellationDeadline, formatEventStart } from '../../utils/format'
import { permissions } from '../../utils/permissions'
import { type ReserveFormValues, reserveFormSchema, SEATS_MAX } from '../../validation/reservations'
import { Button } from '../ui/Button'
import { ConfirmAction } from '../ui/ConfirmAction'
import { FormError } from '../ui/FormError'

const linkClass = 'text-accent underline underline-offset-4'

/** Reserve, or see and cancel your reservation, in the event page's side column. */
export function ReservationPanel({ event }: { event: EventDetail }) {
  const user = useAuthStore((state) => state.user)
  const now = useNow()

  // Drafts, cancelled and ended events already say so at the top of the page.
  if (event.status !== 'published' || event.is_past) {
    return null
  }

  const started = new Date(event.starts_at) <= now
  const mine = event.my_reservation ?? null
  let body
  if (started) {
    body = <p className="text-muted">The event has started. Reservations are closed.</p>
  } else if (!user) {
    body = (
      <p>
        <Link to="/login" search={{ redirect: `/events/${event.slug}` }} className={linkClass}>
          Sign in
        </Link>{' '}
        to reserve seats.
      </p>
    )
  } else if (!permissions.reserve(user, event.organizer_id)) {
    body = (
      <p>
        This is your event.{' '}
        <Link
          to="/organizer/events/$id/reservations"
          params={{ id: event.id }}
          className={linkClass}
        >
          See its reservations
        </Link>
      </p>
    )
  } else if (mine) {
    body = <YourReservation event={event} reservation={mine} now={now} />
  } else if (event.seats_left === 0) {
    body = <p className="text-h3">Sold out</p>
  } else {
    body = <ReserveForm event={event} />
  }

  return (
    <section aria-labelledby="reserve-heading" className="mt-8 grid gap-3 border-t border-ink pt-4">
      <h2 id="reserve-heading" className="display text-h3">
        Reservation
      </h2>
      {body}
    </section>
  )
}

/** After a reservation changes, the event's seat count and the user's lists change too. */
function useRefreshAfterChange(slug: string) {
  const queryClient = useQueryClient()
  return async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: eventsKeys.bySlug(slug) }),
      queryClient.invalidateQueries({ queryKey: eventsKeys.lists }),
      queryClient.invalidateQueries({ queryKey: reservationsKeys.all }),
    ])
  }
}

function ReserveForm({ event }: { event: EventDetail }) {
  const id = useId()
  const refresh = useRefreshAfterChange(event.slug)
  const most = Math.min(SEATS_MAX, event.seats_left)
  const form = useForm<ReserveFormValues>({
    resolver: zodResolver(reserveFormSchema),
    defaultValues: { seats: 1 },
  })
  const reserve = useMutation({
    mutationFn: (values: ReserveFormValues) => reserveSeats(event.id, values.seats),
    onSuccess: refresh,
  })

  return (
    <form
      noValidate
      className="grid gap-3"
      onSubmit={form.handleSubmit((values) => reserve.mutate(values))}
    >
      <div className="flex flex-wrap items-end gap-3">
        <div className="flex flex-col gap-1">
          <label htmlFor={id} className="text-sm font-medium text-ink">
            Seats
          </label>
          <select
            id={id}
            className="border border-rule bg-paper px-3 py-2 text-ink"
            {...form.register('seats', { valueAsNumber: true })}
          >
            {Array.from({ length: most }, (_, i) => i + 1).map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </div>
        <Button type="submit" disabled={reserve.isPending}>
          {reserve.isPending ? 'Reserving…' : 'Reserve'}
        </Button>
      </div>
      <p className="text-small text-muted">
        Up to {SEATS_MAX} seats per person. <CancelRule event={event} />
      </p>
      <FormError message={reserve.isError ? apiErrorMessage(reserve.error) : undefined} />
    </form>
  )
}

function CancelRule({ event }: { event: EventDetail }) {
  const deadline = cancellationDeadline(event.starts_at, event.cancellation_hours)
  return <>You can cancel until {formatEventStart(deadline.toISOString())}.</>
}

interface YourReservationProps {
  event: EventDetail
  reservation: MyReservationRef
  now: Date
}

function YourReservation({ event, reservation, now }: YourReservationProps) {
  const refresh = useRefreshAfterChange(event.slug)
  const [confirming, setConfirming] = useState(false)
  const cancel = useMutation({
    mutationFn: () => cancelReservation(reservation.id),
    onSuccess: async () => {
      setConfirming(false)
      await refresh()
    },
  })
  const deadline = cancellationDeadline(event.starts_at, event.cancellation_hours)
  const canCancel = deadline > now
  const seats = reservation.seats === 1 ? '1 seat' : `${reservation.seats} seats`

  let action
  if (!canCancel) {
    action = (
      <p className="text-small text-muted">
        Cancellation closed on {formatEventStart(deadline.toISOString())}.
      </p>
    )
  } else if (confirming) {
    action = (
      <ConfirmAction
        label="Cancel your reservation?"
        question="Cancel your reservation? The seats go back on sale."
        confirmLabel="Yes, cancel reservation"
        busy={cancel.isPending}
        onConfirm={() => cancel.mutate()}
        onKeep={() => setConfirming(false)}
      />
    )
  } else {
    action = (
      <div className="grid justify-items-start gap-1">
        <Button variant="secondary" onClick={() => setConfirming(true)}>
          Cancel reservation
        </Button>
        <p className="text-small text-muted">
          <CancelRule event={event} />
        </p>
      </div>
    )
  }

  return (
    <div className="grid gap-3">
      <p className="text-h3">You have {seats} reserved.</p>
      {action}
      <Link to="/me/reservations" className={`text-small ${linkClass}`}>
        All my reservations
      </Link>
      <FormError message={cancel.isError ? apiErrorMessage(cancel.error) : undefined} />
    </div>
  )
}
