import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { describe, expect, it, vi } from 'vitest'

import type { EventWrite } from '../api/types'
import { renderWithProviders } from '../test/renderWithProviders'
import { apiUrl, errorResponse, eventsPage, makeEvent, server, signedInAs } from '../test/server'

const ORGANIZER_ID = 'u-org'
const UPLOADED = 'http://localhost:8000/media/abc.webp'

function signInAsOrganizer() {
  return signedInAs('organizer', { id: ORGANIZER_ID })
}

/** Records the body of POST /events and answers with a draft. */
function createRoute(bodies: EventWrite[]) {
  return http.post(apiUrl('/events'), async ({ request }) => {
    const body = (await request.json()) as EventWrite
    bodies.push(body)
    return HttpResponse.json(makeEvent({ ...body, status: 'draft' } as never), { status: 201 })
  })
}

function editor(): HTMLElement {
  return screen.getByRole('textbox', { name: 'Description' })
}

async function fillRequired() {
  const user = userEvent.setup()
  await user.type(await screen.findByLabelText('Title'), 'Jazz Night')
  await user.selectOptions(screen.getByLabelText('Category'), 'music')
  await user.click(editor())
  await user.type(editor(), 'Live jazz.')
  await user.type(screen.getByLabelText('Starts'), '2030-12-12T20:00')
  await user.type(screen.getByLabelText('Ends'), '2030-12-12T23:00')
  await user.type(screen.getByLabelText('City'), 'Novi Sad')
  await user.type(screen.getByLabelText('Venue'), 'Studio M')
  await user.type(screen.getByLabelText('Seats'), '200')
  return user
}

describe('event form: access', () => {
  it('sends a guest to sign in', async () => {
    const { router } = await renderWithProviders('/organizer/events/new')
    expect(router.state.location.pathname).toBe('/login')
  })

  it('shows no access to an attendee', async () => {
    signedInAs('attendee')
    await renderWithProviders('/organizer/events/new')
    expect(await screen.findByRole('heading', { name: 'No access' })).toBeInTheDocument()
  })

  it('is linked from my events', async () => {
    signInAsOrganizer()
    await renderWithProviders('/organizer/events')
    expect(await screen.findByRole('link', { name: 'New event' })).toHaveAttribute(
      'href',
      '/organizer/events/new',
    )
  })
})

describe('new event', () => {
  it('creates a draft with Belgrade times in UTC and returns to my events', async () => {
    signInAsOrganizer()
    const bodies: EventWrite[] = []
    server.use(createRoute(bodies))
    const { router } = await renderWithProviders('/organizer/events/new')

    const user = await fillRequired()
    await user.click(screen.getByRole('button', { name: 'Save draft' }))

    await waitFor(() => expect(router.state.location.pathname).toBe('/organizer/events'))
    expect(bodies).toHaveLength(1)
    expect(bodies[0]).toMatchObject({
      title: 'Jazz Night',
      category: 'music',
      description: '<p>Live jazz.</p>',
      starts_at: '2030-12-12T19:00:00.000Z',
      ends_at: '2030-12-12T22:00:00.000Z',
      city: 'Novi Sad',
      venue: 'Studio M',
      address: null,
      capacity: 200,
      price: 0,
      cancellation_hours: 0,
      tags: [],
      participants: [],
      image: null,
    })
  })

  it('sends the cancellation deadline the organizer chose', async () => {
    signInAsOrganizer()
    const bodies: EventWrite[] = []
    server.use(createRoute(bodies))
    await renderWithProviders('/organizer/events/new')

    const user = await fillRequired()
    await user.selectOptions(
      screen.getByLabelText('Reservations can be cancelled'),
      'Up to 48 hours before the start',
    )
    await user.click(screen.getByRole('button', { name: 'Save draft' }))

    await waitFor(() => expect(bodies).toHaveLength(1))
    expect(bodies[0]?.cancellation_hours).toBe(48)
  })

  it('shows what is missing and sends nothing', async () => {
    signInAsOrganizer()
    const bodies: EventWrite[] = []
    server.use(createRoute(bodies))
    await renderWithProviders('/organizer/events/new')

    await userEvent.click(await screen.findByRole('button', { name: 'Save draft' }))

    expect(await screen.findByText('Enter a title.')).toBeInTheDocument()
    expect(screen.getByText('Choose a category.')).toBeInTheDocument()
    expect(screen.getByText('Write a description.')).toBeInTheDocument()
    expect(screen.getByText('Enter the number of seats.')).toBeInTheDocument()
    expect(screen.getByLabelText('Title')).toHaveFocus()
    expect(bodies).toHaveLength(0)
  })

  it('shows a server refusal under its field', async () => {
    signInAsOrganizer()
    server.use(http.post(apiUrl('/events'), () => errorResponse(422, 'STARTS_IN_PAST')))
    await renderWithProviders('/organizer/events/new')

    const user = await fillRequired()
    await user.click(screen.getByRole('button', { name: 'Save draft' }))

    expect(await screen.findByText('The start must be in the future.')).toBeInTheDocument()
    expect(screen.getByLabelText('Starts')).toHaveAttribute('aria-invalid', 'true')
  })

  it('adds tags with Enter, normalized and once, and suggests used tags', async () => {
    signInAsOrganizer()
    const bodies: EventWrite[] = []
    server.use(
      createRoute(bodies),
      http.get(apiUrl('/events/tags'), () => HttpResponse.json(['jazz', 'rock'])),
    )
    const { container } = await renderWithProviders('/organizer/events/new')

    const user = await fillRequired()
    const tags = screen.getByLabelText('Tags (optional)')
    await user.type(tags, '  Jazz   Night {Enter}')
    await user.type(tags, 'jazz night,')
    await user.type(tags, 'x{Enter}')

    expect(screen.getByText('A tag has 2 to 30 characters.')).toBeInTheDocument()
    const chosen = screen.getByRole('list', { name: 'Chosen tags' })
    expect(within(chosen).getAllByRole('listitem')).toHaveLength(1)
    await waitFor(() =>
      expect([...container.querySelectorAll('datalist option')].map((o) => o.getAttribute('value'))).toContain('rock'),
    )

    await user.clear(tags)
    await user.click(screen.getByRole('button', { name: 'Save draft' }))
    await waitFor(() => expect(bodies).toHaveLength(1))
    expect(bodies[0]?.tags).toEqual(['jazz night'])
  })

  it('adds and removes participants', async () => {
    signInAsOrganizer()
    const bodies: EventWrite[] = []
    server.use(createRoute(bodies))
    await renderWithProviders('/organizer/events/new')

    const user = await fillRequired()
    await user.click(screen.getByRole('button', { name: 'Add person' }))
    const first = screen.getByRole('group', { name: 'Person 1' })
    await user.type(within(first).getByLabelText('Name'), 'Ana Petrović')
    await user.type(within(first).getByLabelText('Role (optional)'), 'speaker')
    await user.click(screen.getByRole('button', { name: 'Add person' }))
    await user.click(screen.getByRole('button', { name: 'Remove person 2' }))
    await user.click(screen.getByRole('button', { name: 'Save draft' }))

    await waitFor(() => expect(bodies).toHaveLength(1))
    expect(bodies[0]?.participants).toEqual([{ name: 'Ana Petrović', role: 'speaker' }])
  })

  it('uploads an image when it is chosen and sends its URL', async () => {
    signInAsOrganizer()
    const bodies: EventWrite[] = []
    let contentType: string | null = null
    server.use(
      createRoute(bodies),
      // The body is not read: in Node, MSW cannot read the stream axios sends for FormData.
      http.post(apiUrl('/images'), ({ request }) => {
        contentType = request.headers.get('content-type')
        return HttpResponse.json({ url: UPLOADED }, { status: 201 })
      }),
    )
    const { container } = await renderWithProviders('/organizer/events/new')

    const user = await fillRequired()
    await user.upload(screen.getByLabelText('Upload image'), new File(['img'], 'a.jpg', { type: 'image/jpeg' }))

    await waitFor(() => expect(container.querySelector(`img[src="${UPLOADED}"]`)).not.toBeNull())
    expect(contentType).toMatch(/^multipart\/form-data; boundary=/)
    await user.click(screen.getByRole('button', { name: 'Save draft' }))
    await waitFor(() => expect(bodies).toHaveLength(1))
    expect(bodies[0]?.image).toBe(UPLOADED)
  })

  it('explains a refused upload and keeps the motif', async () => {
    signInAsOrganizer()
    server.use(http.post(apiUrl('/images'), () => errorResponse(415, 'UNSUPPORTED_IMAGE_TYPE')))
    await renderWithProviders('/organizer/events/new')

    await userEvent.upload(
      await screen.findByLabelText('Upload image'),
      new File(['<?php'], 'a.jpg', { type: 'image/jpeg' }),
    )

    expect(await screen.findByText('Use a JPEG, PNG or WebP image.')).toBeInTheDocument()
    expect(screen.getByLabelText('Upload image')).toBeInTheDocument()
  })

  it('refuses a file over 5 MB without sending it', async () => {
    signInAsOrganizer()
    const sent = vi.fn()
    server.use(http.post(apiUrl('/images'), () => {
      sent()
      return HttpResponse.json({ url: UPLOADED }, { status: 201 })
    }))
    await renderWithProviders('/organizer/events/new')

    const big = new File([new Uint8Array(5 * 1024 * 1024 + 1)], 'big.jpg', { type: 'image/jpeg' })
    await userEvent.upload(await screen.findByLabelText('Upload image'), big)

    expect(await screen.findByText('The image is larger than 5 MB.')).toBeInTheDocument()
    expect(sent).not.toHaveBeenCalled()
  })
})

describe('description editor', () => {
  it('offers headings 2 to 4 and no heading 1', async () => {
    signInAsOrganizer()
    await renderWithProviders('/organizer/events/new')

    const toolbar = await screen.findByRole('toolbar', { name: 'Formatting' })
    for (const name of ['Heading 2', 'Heading 3', 'Heading 4', 'Bold', 'Italic', 'Link', 'Quote']) {
      expect(within(toolbar).getByRole('button', { name })).toBeInTheDocument()
    }
    expect(within(toolbar).queryByRole('button', { name: 'Heading 1' })).toBeNull()
  })

  it('turns a line into a heading', async () => {
    signInAsOrganizer()
    const bodies: EventWrite[] = []
    server.use(createRoute(bodies))
    await renderWithProviders('/organizer/events/new')

    const user = await fillRequired()
    await user.click(screen.getByRole('button', { name: 'Heading 2' }))
    expect(screen.getByRole('button', { name: 'Heading 2' })).toHaveAttribute('aria-pressed', 'true')
    await user.click(screen.getByRole('button', { name: 'Save draft' }))

    await waitFor(() => expect(bodies).toHaveLength(1))
    expect(bodies[0]?.description).toBe('<h2>Live jazz.</h2>')
  })
})

describe('edit event', () => {
  const event = makeEvent({
    id: 'e-1',
    slug: 'jazz-night',
    organizer_id: ORGANIZER_ID,
    description: '<p>Live jazz.</p>',
    tags: ['jazz'],
    seats_taken: 12,
    image: UPLOADED,
  })

  it('fills the form, saves with PUT and opens the event page', async () => {
    signInAsOrganizer()
    let body: EventWrite | null = null
    server.use(
      http.get(apiUrl('/events/e-1'), () => HttpResponse.json(event)),
      http.put(apiUrl('/events/e-1'), async ({ request }) => {
        body = (await request.json()) as EventWrite
        return HttpResponse.json({ ...event, title: 'Jazz Night II', slug: 'jazz-night-ii' })
      }),
      http.get(apiUrl('/events/by-slug/jazz-night-ii'), () =>
        HttpResponse.json({ ...event, title: 'Jazz Night II', slug: 'jazz-night-ii' }),
      ),
    )
    const { router } = await renderWithProviders('/organizer/events/e-1/edit')

    const title = await screen.findByLabelText('Title')
    expect(title).toHaveValue('Jazz Night')
    expect(screen.getByLabelText('Starts')).toHaveValue('2026-12-12T20:00')
    expect(screen.getByText('12 already reserved.')).toBeInTheDocument()
    expect(screen.getByLabelText('Reservations can be cancelled')).toHaveValue('0')
    expect(editor()).toHaveTextContent('Live jazz.')
    await userEvent.clear(title)
    await userEvent.type(title, 'Jazz Night II')
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }))

    await waitFor(() => expect(router.state.location.pathname).toBe('/events/jazz-night-ii'))
    expect(body).toMatchObject({
      title: 'Jazz Night II',
      tags: ['jazz'],
      image: UPLOADED,
      starts_at: '2026-12-12T19:00:00.000Z',
    })
  })

  it('removes the image', async () => {
    signInAsOrganizer()
    let body: EventWrite | null = null
    server.use(
      http.get(apiUrl('/events/e-1'), () => HttpResponse.json(event)),
      http.put(apiUrl('/events/e-1'), async ({ request }) => {
        body = (await request.json()) as EventWrite
        return HttpResponse.json(event)
      }),
      http.get(apiUrl('/events/by-slug/jazz-night'), () => HttpResponse.json(event)),
    )
    await renderWithProviders('/organizer/events/e-1/edit')

    await userEvent.click(await screen.findByRole('button', { name: 'Remove image' }))
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }))

    await waitFor(() => expect(body).not.toBeNull())
    expect(body!.image).toBeNull()
  })

  it.each([
    ['another organizers event', { organizer_id: 'u-other' }, 'You cannot edit this event'],
    ['an ended event', { is_past: true }, 'You cannot edit this event'],
    ['a cancelled event', { status: 'cancelled' as const }, 'This event was cancelled'],
  ])('refuses %s', async (_case, overrides, heading) => {
    signInAsOrganizer()
    server.use(http.get(apiUrl('/events/e-1'), () => HttpResponse.json({ ...event, ...overrides })))

    await renderWithProviders('/organizer/events/e-1/edit')

    expect(await screen.findByRole('heading', { name: heading })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Save changes' })).toBeNull()
  })

  it('is linked from the event page for its organizer only', async () => {
    signInAsOrganizer()
    server.use(
      http.get(apiUrl('/events/by-slug/jazz-night'), () => HttpResponse.json(event)),
      http.get(apiUrl('/events/by-slug/other'), () =>
        HttpResponse.json(makeEvent({ slug: 'other', organizer_id: 'u-other' })),
      ),
    )

    const first = await renderWithProviders('/events/jazz-night')
    expect(await screen.findByRole('link', { name: 'Edit event' })).toHaveAttribute(
      'href',
      '/organizer/events/e-1/edit',
    )
    first.unmount()

    await renderWithProviders('/events/other')
    await screen.findByRole('heading', { name: 'Jazz Night' })
    expect(screen.queryByRole('link', { name: 'Edit event' })).toBeNull()
  })

  it('shows not found for a missing event', async () => {
    signInAsOrganizer()
    server.use(http.get(apiUrl('/events/e-1'), () => errorResponse(404, 'EVENT_NOT_FOUND')))
    server.use(http.get(apiUrl('/events'), () => HttpResponse.json(eventsPage([]))))

    await renderWithProviders('/organizer/events/e-1/edit')

    expect(await screen.findByRole('heading', { name: 'Event not found' })).toBeInTheDocument()
  })
})
