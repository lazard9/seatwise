import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { describe, expect, it } from 'vitest'

import type { EventItem } from '../api/types'
import { renderWithProviders } from '../test/renderWithProviders'
import { apiUrl, errorResponse, eventsPage, makeEvent, server, signedInAs } from '../test/server'

const ORGANIZER_ID = 'u-org'

/** Serves GET /events and records the query string of every call. */
function myEventsRoute(items: EventItem[], calls: URLSearchParams[] = []) {
  return http.get(apiUrl('/events'), ({ request }) => {
    calls.push(new URL(request.url).searchParams)
    return HttpResponse.json(eventsPage(items))
  })
}

function row(title: string): HTMLElement {
  const item = screen.getByRole('link', { name: title }).closest('li')
  if (!item) throw new Error(`No row for ${title}`)
  return item
}

describe('my events: access', () => {
  it('sends a guest to sign in', async () => {
    const { router } = await renderWithProviders('/organizer/events')
    expect(router.state.location.pathname).toBe('/login')
  })

  it('shows no access to an attendee', async () => {
    signedInAs('attendee')
    await renderWithProviders('/organizer/events')
    expect(await screen.findByRole('heading', { name: 'No access' })).toBeInTheDocument()
  })

  it.each(['organizer', 'admin'] as const)('opens for an %s', async (role) => {
    signedInAs(role)
    server.use(myEventsRoute([]))
    await renderWithProviders('/organizer/events')
    expect(await screen.findByRole('heading', { name: 'My events' })).toBeInTheDocument()
  })

  it.each([
    ['admin', true],
    ['organizer', true],
    ['attendee', false],
  ] as const)('the My events link in the header for %s: %s', async (role, shown) => {
    signedInAs(role)
    await renderWithProviders('/')
    await screen.findByRole('button', { name: 'Sign out' })
    expect(screen.queryByRole('link', { name: 'My events' }) !== null).toBe(shown)
  })
})

describe('my events: list', () => {
  it('asks for the callers own upcoming events and shows every status', async () => {
    signedInAs('organizer', { id: ORGANIZER_ID })
    const calls: URLSearchParams[] = []
    server.use(
      myEventsRoute(
        [
          makeEvent({ id: 'e-1', title: 'Draft night', slug: 'draft-night', status: 'draft' }),
          makeEvent({ id: 'e-2', title: 'Jazz Night', status: 'published', seats_taken: 162 }),
          makeEvent({ id: 'e-3', title: 'Gone', slug: 'gone', status: 'cancelled' }),
        ],
        calls,
      ),
    )

    await renderWithProviders('/organizer/events')

    expect(await screen.findByRole('link', { name: 'Draft night' })).toHaveAttribute(
      'href',
      '/events/draft-night',
    )
    // The last call: a late request from the previous test can arrive first.
    expect(calls.at(-1)?.get('mine')).toBe('true')
    expect(calls.at(-1)?.get('when')).toBe('upcoming')
    expect(within(row('Draft night')).getByText('Draft')).toBeInTheDocument()
    expect(within(row('Jazz Night')).getByText(/162 of 200 seats taken/)).toBeInTheDocument()
    expect(within(row('Gone')).getByText('Cancelled')).toBeInTheDocument()
    // Only a draft can be published; a cancelled event has no actions.
    expect(within(row('Draft night')).getByRole('button', { name: 'Publish Draft night' })).toBeInTheDocument()
    expect(within(row('Jazz Night')).queryByRole('button', { name: /Publish/ })).toBeNull()
    expect(within(row('Gone')).queryByRole('button')).toBeNull()
  })

  it('switches to past events through the URL', async () => {
    signedInAs('organizer', { id: ORGANIZER_ID })
    const calls: URLSearchParams[] = []
    server.use(myEventsRoute([], calls))

    const { router } = await renderWithProviders('/organizer/events')
    await userEvent.click(await screen.findByRole('link', { name: 'Past' }))

    expect(await screen.findByText('You have no past events.')).toBeInTheDocument()
    expect(router.state.location.search).toEqual({ when: 'past' })
    expect(calls.at(-1)?.get('when')).toBe('past')
  })

  it('offers no changes on an ended event to its organizer', async () => {
    signedInAs('organizer', { id: ORGANIZER_ID })
    server.use(myEventsRoute([makeEvent({ title: 'Old show', status: 'draft', is_past: true })]))

    await renderWithProviders('/organizer/events?when=past')

    await screen.findByRole('link', { name: 'Old show' })
    expect(within(row('Old show')).queryByRole('button')).toBeNull()
  })

  it('still offers changes on an ended event to an admin', async () => {
    signedInAs('admin', { id: ORGANIZER_ID })
    server.use(myEventsRoute([makeEvent({ title: 'Old show', status: 'draft', is_past: true })]))

    await renderWithProviders('/organizer/events?when=past')

    await screen.findByRole('link', { name: 'Old show' })
    expect(within(row('Old show')).getByRole('button', { name: 'Publish Old show' })).toBeInTheDocument()
  })
})

describe('my events: publish and cancel', () => {
  it('publishes a draft and refreshes the list', async () => {
    signedInAs('organizer', { id: ORGANIZER_ID })
    let status: EventItem['status'] = 'draft'
    server.use(
      http.get(apiUrl('/events'), () =>
        HttpResponse.json(eventsPage([makeEvent({ title: 'Draft night', status })])),
      ),
      http.post(apiUrl('/events/e-1/publish'), () => {
        status = 'published'
        return HttpResponse.json(makeEvent({ status }))
      }),
    )

    await renderWithProviders('/organizer/events')
    await userEvent.click(await screen.findByRole('button', { name: 'Publish Draft night' }))

    expect(await within(row('Draft night')).findByText('Published')).toBeInTheDocument()
  })

  it('asks before cancelling, and keeping it changes nothing', async () => {
    signedInAs('organizer', { id: ORGANIZER_ID })
    let cancelled = false
    server.use(
      myEventsRoute([makeEvent({ title: 'Jazz Night' })]),
      http.post(apiUrl('/events/e-1/cancel'), () => {
        cancelled = true
        return HttpResponse.json(makeEvent({ status: 'cancelled' }))
      }),
    )

    await renderWithProviders('/organizer/events')
    await userEvent.click(await screen.findByRole('button', { name: 'Cancel Jazz Night' }))

    const keep = screen.getByRole('button', { name: 'Keep it' })
    expect(keep).toHaveFocus()
    await userEvent.click(keep)
    expect(screen.getByRole('button', { name: 'Cancel Jazz Night' })).toBeInTheDocument()
    expect(cancelled).toBe(false)
  })

  it('cancels after the organizer confirms', async () => {
    signedInAs('organizer', { id: ORGANIZER_ID })
    let status: EventItem['status'] = 'published'
    server.use(
      http.get(apiUrl('/events'), () =>
        HttpResponse.json(eventsPage([makeEvent({ title: 'Jazz Night', status })])),
      ),
      http.post(apiUrl('/events/e-1/cancel'), () => {
        status = 'cancelled'
        return HttpResponse.json(makeEvent({ status }))
      }),
    )

    await renderWithProviders('/organizer/events')
    await userEvent.click(await screen.findByRole('button', { name: 'Cancel Jazz Night' }))
    await userEvent.click(screen.getByRole('button', { name: 'Yes, cancel event' }))

    expect(await within(row('Jazz Night')).findByText('Cancelled')).toBeInTheDocument()
    expect(within(row('Jazz Night')).queryByRole('button')).toBeNull()
  })

  it('shows the reason when the server refuses', async () => {
    signedInAs('organizer', { id: ORGANIZER_ID })
    server.use(
      myEventsRoute([makeEvent({ title: 'Draft night', status: 'draft' })]),
      http.post(apiUrl('/events/e-1/publish'), () => errorResponse(400, 'INVALID_TRANSITION')),
    )

    await renderWithProviders('/organizer/events')
    await userEvent.click(await screen.findByRole('button', { name: 'Publish Draft night' }))

    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent('The event changed in the meantime.'),
    )
  })
})
