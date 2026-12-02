import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { describe, expect, it } from 'vitest'

import { renderWithProviders } from '../test/renderWithProviders'
import {
  apiUrl,
  errorResponse,
  eventsPage,
  makeEvent,
  makeEventDetail,
  server,
  signedInAs,
} from '../test/server'

/** A small backend: which events are saved, and every change it was asked for. */
function favoritesBackend(savedIds: string[] = []) {
  const saved = new Set(savedIds)
  const calls: string[] = []
  const events = () =>
    [
      makeEvent(),
      makeEvent({ id: 'e-2', title: 'Ujka Vanja', slug: 'ujka-vanja' }),
    ].map((event) => ({ ...event, is_favorite: saved.has(event.id) }))
  server.use(
    http.get(apiUrl('/events'), () => HttpResponse.json(eventsPage(events()))),
    http.get(apiUrl('/me/favorites'), () =>
      HttpResponse.json(eventsPage(events().filter((event) => event.is_favorite))),
    ),
    http.put(apiUrl('/me/favorites/:id'), ({ params }) => {
      calls.push(`PUT ${String(params.id)}`)
      saved.add(String(params.id))
      return new HttpResponse(null, { status: 204 })
    }),
    http.delete(apiUrl('/me/favorites/:id'), ({ params }) => {
      calls.push(`DELETE ${String(params.id)}`)
      saved.delete(String(params.id))
      return new HttpResponse(null, { status: 204 })
    }),
  )
  return { saved, calls }
}

const heart = (title: string) => screen.findByRole('button', { name: `Favorite ${title}` })

/** A promise the test settles by hand, to hold a response back. */
function gate() {
  let open = () => {}
  const opened = new Promise<void>((resolve) => {
    open = resolve
  })
  return { open, opened }
}

describe('the heart', () => {
  it('is hidden from guests', async () => {
    favoritesBackend()
    await renderWithProviders('/')
    expect(await screen.findByRole('heading', { name: 'Jazz Night' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Favorite/ })).toBeNull()
  })

  it.each(['admin', 'organizer', 'attendee'] as const)('saves and forgets for an %s', async (role) => {
    signedInAs(role)
    const { calls } = favoritesBackend()
    await renderWithProviders('/')

    expect(await heart('Jazz Night')).toHaveAttribute('aria-pressed', 'false')
    await userEvent.click(await heart('Jazz Night'))
    await waitFor(() => expect(calls).toEqual(['PUT e-1']))
    expect(await heart('Jazz Night')).toHaveAttribute('aria-pressed', 'true')
    expect(await heart('Ujka Vanja')).toHaveAttribute('aria-pressed', 'false')

    await userEvent.click(await heart('Jazz Night'))
    await waitFor(() => expect(calls).toEqual(['PUT e-1', 'DELETE e-1']))
    expect(await heart('Jazz Night')).toHaveAttribute('aria-pressed', 'false')
  })

  it('changes before the server answers, and goes back when it refuses', async () => {
    signedInAs('attendee')
    favoritesBackend()
    const { open, opened } = gate()
    server.use(
      http.put(apiUrl('/me/favorites/e-1'), async () => {
        await opened
        return errorResponse(409, 'EVENT_CANCELLED')
      }),
    )
    await renderWithProviders('/')

    await userEvent.click(await heart('Jazz Night'))
    await waitFor(async () =>
      expect(await heart('Jazz Night')).toHaveAttribute('aria-pressed', 'true'),
    )
    expect(screen.queryByRole('alert')).toBeNull()

    open()
    expect(await screen.findByRole('alert')).toHaveTextContent('This event was cancelled.')
    expect(await heart('Jazz Night')).toHaveAttribute('aria-pressed', 'false')
  })

  it('a refused heart leaves another one that was saved meanwhile', async () => {
    signedInAs('attendee')
    const { calls } = favoritesBackend()
    const { open, opened } = gate()
    server.use(
      http.put(apiUrl('/me/favorites/e-1'), async () => {
        await opened
        return errorResponse(409, 'EVENT_CANCELLED')
      }),
    )
    await renderWithProviders('/')

    await userEvent.click(await heart('Jazz Night'))
    await userEvent.click(await heart('Ujka Vanja'))
    await waitFor(() => expect(calls).toEqual(['PUT e-2']))
    open()

    await screen.findByRole('alert')
    expect(await heart('Jazz Night')).toHaveAttribute('aria-pressed', 'false')
    expect(await heart('Ujka Vanja')).toHaveAttribute('aria-pressed', 'true')
  })

  it('sends quick clicks on one heart in order', async () => {
    signedInAs('attendee')
    const { calls, saved } = favoritesBackend()
    const { open, opened } = gate()
    server.use(
      http.put(apiUrl('/me/favorites/e-1'), async () => {
        await opened
        calls.push('PUT e-1')
        saved.add('e-1')
        return new HttpResponse(null, { status: 204 })
      }),
    )
    await renderWithProviders('/')

    await userEvent.click(await heart('Jazz Night'))
    await waitFor(async () =>
      expect(await heart('Jazz Night')).toHaveAttribute('aria-pressed', 'true'),
    )
    await userEvent.click(await heart('Jazz Night'))
    await waitFor(async () =>
      expect(await heart('Jazz Night')).toHaveAttribute('aria-pressed', 'false'),
    )
    expect(calls).toEqual([])
    open()

    await waitFor(() => expect(calls).toEqual(['PUT e-1', 'DELETE e-1']))
    expect(await heart('Jazz Night')).toHaveAttribute('aria-pressed', 'false')
  })

  it('works on the event page', async () => {
    signedInAs('attendee')
    const { saved } = favoritesBackend()
    server.use(
      http.get(apiUrl('/events/by-slug/jazz-night'), () =>
        HttpResponse.json(makeEventDetail({ is_favorite: saved.has('e-1') })),
      ),
    )
    await renderWithProviders('/events/jazz-night')

    await userEvent.click(await heart('Jazz Night'))

    await waitFor(() => expect(saved.has('e-1')).toBe(true))
    expect(await heart('Jazz Night')).toHaveAttribute('aria-pressed', 'true')
  })

  it.each([
    ['draft', false, false],
    ['cancelled', false, false],
    ['cancelled', true, true],
  ] as const)('on a %s event, saved %s: shown %s', async (status, isFavorite, shown) => {
    signedInAs('attendee')
    server.use(
      http.get(apiUrl('/events/by-slug/jazz-night'), () =>
        HttpResponse.json(makeEventDetail({ status, is_favorite: isFavorite })),
      ),
    )
    await renderWithProviders('/events/jazz-night')
    await screen.findByRole('heading', { level: 1, name: 'Jazz Night' })
    expect(screen.queryByRole('button', { name: 'Favorite Jazz Night' }) !== null).toBe(shown)
  })
})

describe('my favorites', () => {
  it('sends a guest to sign in and back', async () => {
    const { router } = await renderWithProviders('/me/favorites')
    expect(router.state.location.pathname).toBe('/login')
    expect(router.state.location.search).toEqual({ redirect: '/me/favorites' })
  })

  it('lists saved events, and a removed one leaves the list', async () => {
    signedInAs('attendee')
    favoritesBackend(['e-1', 'e-2'])
    await renderWithProviders('/me/favorites')

    await userEvent.click(await heart('Jazz Night'))

    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Jazz Night' })).toBeNull())
    expect(screen.getByRole('heading', { name: 'Ujka Vanja' })).toBeInTheDocument()
  })

  it('marks a cancelled event', async () => {
    signedInAs('attendee')
    server.use(
      http.get(apiUrl('/me/favorites'), () =>
        HttpResponse.json(eventsPage([makeEvent({ status: 'cancelled', is_favorite: true })])),
      ),
    )
    await renderWithProviders('/me/favorites')
    expect(await screen.findByText('Cancelled')).toBeInTheDocument()
  })

  it('keeps the tab and the page in the URL', async () => {
    signedInAs('attendee')
    const calls: URLSearchParams[] = []
    server.use(
      http.get(apiUrl('/me/favorites'), ({ request }) => {
        const params = new URL(request.url).searchParams
        calls.push(params)
        const items = params.get('when') === 'past' ? [] : [makeEvent({ is_favorite: true })]
        return HttpResponse.json(eventsPage(items, items.length * 30))
      }),
    )
    const { router } = await renderWithProviders('/me/favorites')

    await userEvent.click(await screen.findByRole('link', { name: 'Next' }))
    await waitFor(() => expect(calls.at(-1)?.get('page')).toBe('2'))
    expect(router.state.location.search).toEqual({ page: 2 })

    await userEvent.click(screen.getByRole('link', { name: 'Past' }))
    expect(await screen.findByText('You have no past favorites.')).toBeInTheDocument()
    expect(router.state.location.search).toEqual({ when: 'past' })
    expect(calls.at(-1)?.get('page')).toBe('1')
  })

  it('is linked in the header for a signed-in user', async () => {
    signedInAs('attendee')
    await renderWithProviders('/')
    expect(await screen.findByRole('link', { name: 'My favorites' })).toHaveAttribute(
      'href',
      '/me/favorites',
    )
  })
})
