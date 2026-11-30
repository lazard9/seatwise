import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { describe, expect, it } from 'vitest'

import type { EventDetail, EventReservation, MyReservation } from '../api/types'
import { renderWithProviders } from '../test/renderWithProviders'
import {
  apiUrl,
  errorResponse,
  eventsPage,
  makeEventDetail,
  makeMyReservation,
  server,
  signedInAs,
} from '../test/server'

const HOUR = 60 * 60 * 1000

/** Times relative to now, so the tests do not expire. */
function times(hoursFromNow: number, cancellationHours: 0 | 24 | 48 = 0) {
  const start = new Date(Date.now() + hoursFromNow * HOUR)
  return {
    starts_at: start.toISOString(),
    ends_at: new Date(start.getTime() + 2 * HOUR).toISOString(),
    cancellation_hours: cancellationHours,
  }
}

const upcoming = times(24 * 10)

/** Serves the event page; `current` decides what it answers, so a test can change it. */
function serveEvent(current: () => EventDetail) {
  server.use(http.get(apiUrl('/events/by-slug/jazz-night'), () => HttpResponse.json(current())))
}

function panel(): HTMLElement {
  return screen.getByRole('region', { name: 'Reservation' })
}

describe('event page: reserving', () => {
  it('asks a guest to sign in and come back', async () => {
    serveEvent(() => makeEventDetail(upcoming))

    await renderWithProviders('/events/jazz-night')

    const region = await screen.findByRole('region', { name: 'Reservation' })
    expect(within(region).getByRole('link', { name: 'Sign in' })).toHaveAttribute(
      'href',
      '/login?redirect=%2Fevents%2Fjazz-night',
    )
  })

  it('reserves seats and then shows the reservation', async () => {
    signedInAs('attendee')
    let event = makeEventDetail(upcoming)
    let body: unknown = null
    serveEvent(() => event)
    server.use(
      http.post(apiUrl('/events/e-1/reservations'), async ({ request }) => {
        body = await request.json()
        event = { ...event, seats_left: 36, my_reservation: { id: 'r-1', seats: 2 } }
        return HttpResponse.json(makeMyReservation(), { status: 201 })
      }),
    )
    await renderWithProviders('/events/jazz-night')

    await userEvent.selectOptions(await screen.findByLabelText('Seats'), '2')
    await userEvent.click(screen.getByRole('button', { name: 'Reserve' }))

    expect(await within(panel()).findByText('You have 2 seats reserved.')).toBeInTheDocument()
    expect(body).toEqual({ seats: 2 })
    expect(screen.getByText('36 of 200 left')).toBeInTheDocument()
  })

  it('offers no more seats than are left, and at most six', async () => {
    signedInAs('attendee')
    serveEvent(() => makeEventDetail({ ...upcoming, seats_left: 3 }))

    await renderWithProviders('/events/jazz-night')

    const options = within(await screen.findByLabelText('Seats')).getAllByRole('option')
    expect(options.map((o) => o.textContent)).toEqual(['1', '2', '3'])
  })

  it('explains a refusal from the server', async () => {
    signedInAs('attendee')
    serveEvent(() => makeEventDetail(upcoming))
    server.use(http.post(apiUrl('/events/e-1/reservations'), () => errorResponse(409, 'EVENT_FULL')))
    await renderWithProviders('/events/jazz-night')

    await userEvent.click(await screen.findByRole('button', { name: 'Reserve' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('Not enough seats are left')
  })

  it('says sold out when no seats are left', async () => {
    signedInAs('attendee')
    serveEvent(() => makeEventDetail({ ...upcoming, seats_left: 0, seats_taken: 200 }))

    await renderWithProviders('/events/jazz-night')

    expect(await within(await screen.findByRole('region', { name: 'Reservation' })).findByText('Sold out')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Reserve' })).toBeNull()
  })

  it('points the organizer of the event to its reservations', async () => {
    signedInAs('organizer', { id: 'u-org' })
    serveEvent(() => makeEventDetail(upcoming))

    await renderWithProviders('/events/jazz-night')

    expect(await screen.findByRole('link', { name: 'See its reservations' })).toHaveAttribute(
      'href',
      '/organizer/events/e-1/reservations',
    )
    expect(screen.queryByRole('button', { name: 'Reserve' })).toBeNull()
  })

  it.each([
    ['a cancelled event', { status: 'cancelled' as const }],
    ['an ended event', { is_past: true }],
  ])('shows no reservation box on %s', async (_case, overrides) => {
    signedInAs('attendee')
    serveEvent(() => makeEventDetail({ ...upcoming, ...overrides }))

    await renderWithProviders('/events/jazz-night')

    await screen.findByRole('heading', { level: 1, name: 'Jazz Night' })
    expect(screen.queryByRole('region', { name: 'Reservation' })).toBeNull()
  })

  it('says reservations are closed once the event has started', async () => {
    signedInAs('attendee')
    serveEvent(() => makeEventDetail(times(-1)))

    await renderWithProviders('/events/jazz-night')

    expect(await screen.findByText('The event has started. Reservations are closed.')).toBeInTheDocument()
  })
})

describe('event page: cancelling', () => {
  it('asks first, then cancels and offers to reserve again', async () => {
    signedInAs('attendee')
    let event = makeEventDetail({ ...upcoming, my_reservation: { id: 'r-1', seats: 2 } })
    let cancelled = false
    serveEvent(() => event)
    server.use(
      http.post(apiUrl('/reservations/r-1/cancel'), () => {
        cancelled = true
        event = { ...event, my_reservation: null }
        return HttpResponse.json(makeMyReservation({ status: 'cancelled' }))
      }),
    )
    await renderWithProviders('/events/jazz-night')

    await userEvent.click(await screen.findByRole('button', { name: 'Cancel reservation' }))
    expect(screen.getByRole('button', { name: 'Keep it' })).toHaveFocus()
    expect(cancelled).toBe(false)
    await userEvent.click(screen.getByRole('button', { name: 'Yes, cancel reservation' }))

    expect(await screen.findByRole('button', { name: 'Reserve' })).toBeInTheDocument()
    expect(cancelled).toBe(true)
  })

  it('shows the deadline and no cancel button once it has passed', async () => {
    signedInAs('attendee')
    // Starts in 30 hours; cancelling closed 18 hours ago.
    serveEvent(() =>
      makeEventDetail({ ...times(30, 48), my_reservation: { id: 'r-1', seats: 1 } }),
    )

    await renderWithProviders('/events/jazz-night')

    expect(await screen.findByText('You have 1 seat reserved.')).toBeInTheDocument()
    expect(screen.getByText(/^Cancellation closed on/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Cancel reservation' })).toBeNull()
  })
})

describe('my reservations', () => {
  function serveMine(items: () => MyReservation[], calls: URLSearchParams[] = []) {
    server.use(
      http.get(apiUrl('/me/reservations'), ({ request }) => {
        calls.push(new URL(request.url).searchParams)
        const list = items()
        return HttpResponse.json({ items: list, total: list.length, page: 1, page_size: 20 })
      }),
    )
  }

  it('sends a guest to sign in', async () => {
    const { router } = await renderWithProviders('/me/reservations')
    expect(router.state.location.pathname).toBe('/login')
  })

  it('is linked from the header for every signed-in user', async () => {
    signedInAs('attendee')
    serveMine(() => [])
    await renderWithProviders('/')

    await userEvent.click(await screen.findByRole('link', { name: 'My reservations' }))

    expect(await screen.findByRole('heading', { name: 'My reservations' })).toBeInTheDocument()
    expect(await screen.findByText('You have no upcoming reservations.')).toBeInTheDocument()
  })

  it('lists reservations with their status and asks for upcoming ones', async () => {
    signedInAs('attendee')
    const calls: URLSearchParams[] = []
    const event = makeMyReservation().event
    serveMine(
      () => [
        makeMyReservation({ event: { ...event, ...times(48) } }),
        makeMyReservation({
          id: 'r-2',
          status: 'cancelled',
          cancelled_by: 'organizer',
          event: { ...event, title: 'Gone', slug: 'gone', status: 'cancelled' },
        }),
      ],
      calls,
    )

    await renderWithProviders('/me/reservations')

    expect(await screen.findByRole('link', { name: 'Jazz Night' })).toHaveAttribute(
      'href',
      '/events/jazz-night',
    )
    expect(calls[0]?.get('when')).toBe('upcoming')
    expect(screen.getByText('Confirmed')).toBeInTheDocument()
    expect(screen.getByText('Cancelled by the organizer')).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: /Cancel reservation/ })).toHaveLength(1)
  })

  it('cancels after confirming', async () => {
    signedInAs('attendee')
    let status: MyReservation['status'] = 'confirmed'
    const event = { ...makeMyReservation().event, ...times(48) }
    serveMine(() => [makeMyReservation({ status, event })])
    server.use(
      http.post(apiUrl('/reservations/r-1/cancel'), () => {
        status = 'cancelled'
        return HttpResponse.json(makeMyReservation({ status }))
      }),
    )
    await renderWithProviders('/me/reservations')

    await userEvent.click(
      await screen.findByRole('button', { name: 'Cancel reservation for Jazz Night' }),
    )
    await userEvent.click(screen.getByRole('button', { name: 'Yes, cancel reservation' }))

    expect(await screen.findByText('Cancelled')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Cancel reservation/ })).toBeNull()
  })

  it('says when cancelling has closed', async () => {
    signedInAs('attendee')
    const event = { ...makeMyReservation().event, ...times(10, 24) }
    serveMine(() => [makeMyReservation({ event })])

    await renderWithProviders('/me/reservations')

    expect(await screen.findByText('Cancellation closed')).toBeInTheDocument()
  })

  it('switches to past reservations through the URL', async () => {
    signedInAs('attendee')
    const calls: URLSearchParams[] = []
    serveMine(() => [], calls)

    const { router } = await renderWithProviders('/me/reservations')
    await userEvent.click(await screen.findByRole('link', { name: 'Past' }))

    expect(await screen.findByText('You have no past reservations.')).toBeInTheDocument()
    expect(router.state.location.search).toEqual({ when: 'past' })
    expect(calls.at(-1)?.get('when')).toBe('past')
  })
})

describe('reservations for one event', () => {
  const rows: EventReservation[] = [
    {
      id: 'r-2',
      event_id: 'e-1',
      seats: 3,
      status: 'confirmed',
      created_at: '2026-11-29T18:00:00Z',
      cancelled_at: null,
      cancelled_by: null,
      user: { id: 'u-2', display_name: 'Marko', email: 'marko@example.com' },
    },
    {
      id: 'r-1',
      event_id: 'e-1',
      seats: 1,
      status: 'cancelled',
      created_at: '2026-11-28T18:00:00Z',
      cancelled_at: '2026-11-29T10:00:00Z',
      cancelled_by: 'user',
      user: { id: 'u-1', display_name: 'Ana', email: 'ana@example.com' },
    },
  ]

  function serveList(calls: URLSearchParams[] = [], event = makeEventDetail(upcoming)) {
    server.use(
      http.get(apiUrl('/events/e-1'), () => HttpResponse.json(event)),
      http.get(apiUrl('/events/e-1/reservations'), ({ request }) => {
        const params = new URL(request.url).searchParams
        calls.push(params)
        const status = params.get('status')
        const items = status ? rows.filter((r) => r.status === status) : rows
        return HttpResponse.json({ items, total: items.length, page: 1, page_size: 50 })
      }),
    )
  }

  it('shows who reserved, with email and seats', async () => {
    signedInAs('organizer', { id: 'u-org' })
    serveList()

    await renderWithProviders('/organizer/events/e-1/reservations')

    expect(await screen.findByText('Marko')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'marko@example.com' })).toHaveAttribute(
      'href',
      'mailto:marko@example.com',
    )
    expect(screen.getByText('3 seats')).toBeInTheDocument()
    expect(screen.getByText('162 of 200 seats taken')).toBeInTheDocument()
    expect(screen.getByText('2 reservations')).toBeInTheDocument()
  })

  it('filters by status through the URL', async () => {
    signedInAs('organizer', { id: 'u-org' })
    const calls: URLSearchParams[] = []
    serveList(calls)
    const { router } = await renderWithProviders('/organizer/events/e-1/reservations')

    await userEvent.click(await screen.findByRole('link', { name: 'Confirmed' }))

    await waitFor(() => expect(screen.queryByText('ana@example.com')).toBeNull())
    expect(router.state.location.search).toEqual({ status: 'confirmed' })
    expect(calls.at(-1)?.get('status')).toBe('confirmed')
  })

  it('shows the server refusal to another organizer', async () => {
    signedInAs('organizer', { id: 'u-other' })
    server.use(
      http.get(apiUrl('/events/e-1'), () => HttpResponse.json(makeEventDetail(upcoming))),
      http.get(apiUrl('/events/e-1/reservations'), () => errorResponse(403, 'NOT_EVENT_OWNER')),
    )

    await renderWithProviders('/organizer/events/e-1/reservations')

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Only the organizer of this event and admins can see its reservations.',
    )
  })

  it('shows no access to an attendee', async () => {
    signedInAs('attendee')
    await renderWithProviders('/organizer/events/e-1/reservations')
    expect(await screen.findByRole('heading', { name: 'No access' })).toBeInTheDocument()
  })

  it('is linked from my events', async () => {
    signedInAs('organizer', { id: 'u-org' })
    server.use(http.get(apiUrl('/events'), () => HttpResponse.json(eventsPage([makeEventDetail(upcoming)]))))

    await renderWithProviders('/organizer/events')

    expect(await screen.findByRole('link', { name: 'Reservations for Jazz Night' })).toHaveAttribute(
      'href',
      '/organizer/events/e-1/reservations',
    )
  })
})
