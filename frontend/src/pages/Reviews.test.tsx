import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { describe, expect, it } from 'vitest'

import type { EventDetail, Review, ReviewWrite } from '../api/types'
import { renderWithProviders } from '../test/renderWithProviders'
import {
  apiUrl,
  errorResponse,
  eventsPage,
  makeEvent,
  makeEventDetail,
  makeReview,
  server,
  signedInAs,
} from '../test/server'

const PAST = {
  is_past: true,
  starts_at: '2026-11-01T19:00:00Z',
  ends_at: '2026-11-01T22:00:00Z',
}
const ATTENDED = { my_reservation: { id: 'r-1', seats: 1 } }
const ANA = { id: 'u-ana', display_name: 'Ana' }

/** A small review backend: `event` and `reviews` change as the page writes. */
function serve(overrides: Partial<EventDetail> = {}, reviews: Review[] = []) {
  const state = { event: makeEventDetail({ ...PAST, ...overrides }), reviews }
  const rate = () => {
    const sum = state.reviews.reduce((all, review) => all + review.rating, 0)
    state.event.rating_count = state.reviews.length
    state.event.rating_avg = state.reviews.length ? sum / state.reviews.length : 0
    state.event.my_review = state.reviews.find((review) => review.author.id === ANA.id) ?? null
  }
  rate()
  server.use(
    http.get(apiUrl('/events/by-slug/jazz-night'), () => HttpResponse.json(state.event)),
    http.get(apiUrl('/events/e-1/reviews'), ({ request }) => {
      const page = Number(new URL(request.url).searchParams.get('page'))
      return HttpResponse.json({
        items: state.reviews.slice((page - 1) * 10, page * 10),
        total: state.reviews.length,
        page,
        page_size: 10,
      })
    }),
    http.post(apiUrl('/events/e-1/reviews'), async ({ request }) => {
      const body = (await request.json()) as ReviewWrite
      const review = makeReview({ id: 'rv-new', author: ANA, ...body })
      state.reviews = [review, ...state.reviews]
      rate()
      return HttpResponse.json(review, { status: 201 })
    }),
    http.put(apiUrl('/reviews/:id'), async ({ request, params }) => {
      const body = (await request.json()) as ReviewWrite
      state.reviews = state.reviews.map((review) =>
        review.id === params.id
          ? { ...review, ...body, updated_at: '2026-11-04T10:00:00Z' }
          : review,
      )
      rate()
      return HttpResponse.json(state.reviews.find((review) => review.id === params.id))
    }),
    http.delete(apiUrl('/reviews/:id'), ({ params }) => {
      state.reviews = state.reviews.filter((review) => review.id !== params.id)
      rate()
      return new HttpResponse(null, { status: 204 })
    }),
  )
  return state
}

async function openReviews() {
  await renderWithProviders('/events/jazz-night')
  return within(await screen.findByRole('region', { name: 'Reviews' }))
}

describe('reviews on the event page', () => {
  it('shows guests the reviews and a way to sign in', async () => {
    serve({}, [makeReview({ text: 'Great sound.' })])

    const section = await openReviews()

    const item = within(await section.findByRole('article', { name: 'Review by Marko' }))
    expect(item.getByText('Great sound.')).toBeInTheDocument()
    expect(item.getByRole('img', { name: '4 out of 5' })).toBeInTheDocument()
    expect(section.getByText('4.0 out of 5, 1 review')).toBeInTheDocument()
    expect(section.getByRole('link', { name: 'Sign in' })).toBeInTheDocument()
    expect(section.queryByRole('button')).not.toBeInTheDocument()
  })

  it('shows review text as text, never as HTML', async () => {
    serve({}, [makeReview({ text: '<b>bold</b>' })])

    const section = await openReviews()

    expect(await section.findByText('<b>bold</b>')).toBeInTheDocument()
  })

  it('is absent before the event ends', async () => {
    serve({ is_past: false })

    await renderWithProviders('/events/jazz-night')

    await screen.findByRole('heading', { name: 'Jazz Night' })
    expect(screen.queryByRole('region', { name: 'Reviews' })).not.toBeInTheDocument()
  })

  it('tells people without a reservation why they cannot review', async () => {
    signedInAs('attendee')
    serve()

    const section = await openReviews()

    expect(
      section.getByText('Only people who had a reservation can write a review.'),
    ).toBeInTheDocument()
    expect(section.queryByRole('form')).not.toBeInTheDocument()
  })

  it('does not offer organizers to review their own event', async () => {
    signedInAs('organizer', { id: 'u-org' })
    serve(ATTENDED)

    const section = await openReviews()

    expect(await section.findByText('No reviews yet.')).toBeInTheDocument()
    expect(section.queryByRole('form')).not.toBeInTheDocument()
  })

  it('posts a review and shows it once, with the new rating', async () => {
    signedInAs('attendee')
    serve(ATTENDED, [makeReview({ rating: 4 })])
    const section = await openReviews()

    await userEvent.click(section.getByRole('radio', { name: '5' }))
    await userEvent.type(section.getByLabelText('Review (optional)'), 'Loved it.')
    await userEvent.click(section.getByRole('button', { name: 'Post review' }))

    expect(await section.findByText('4.5 out of 5, 2 reviews')).toBeInTheDocument()
    expect(section.getByText('Loved it.')).toBeInTheDocument()
    expect(section.queryByRole('form')).not.toBeInTheDocument()
    expect(section.getAllByRole('article', { name: 'Review by Ana' })).toHaveLength(1)
  })

  it('needs a rating before it sends anything', async () => {
    signedInAs('attendee')
    const state = serve(ATTENDED)
    const section = await openReviews()

    await userEvent.click(section.getByRole('button', { name: 'Post review' }))

    expect(await section.findByText('Choose a rating.')).toBeInTheDocument()
    expect(state.reviews).toHaveLength(0)
  })

  it('shows why the server refused', async () => {
    signedInAs('attendee')
    serve(ATTENDED)
    server.use(http.post(apiUrl('/events/e-1/reviews'), () => errorResponse(403, 'NOT_ATTENDED')))
    const section = await openReviews()

    await userEvent.click(section.getByRole('radio', { name: '3' }))
    await userEvent.click(section.getByRole('button', { name: 'Post review' }))

    expect(await section.findByRole('alert')).toHaveTextContent(
      'Only people who had a reservation can write a review.',
    )
  })

  it('edits the own review, starting from what is saved', async () => {
    signedInAs('attendee')
    serve(ATTENDED, [makeReview({ id: 'rv-mine', author: ANA, rating: 2, text: 'Too loud.' })])
    const section = await openReviews()

    await userEvent.click(section.getByRole('button', { name: 'Edit your review' }))
    expect(section.getByRole('radio', { name: '2' })).toBeChecked()
    expect(section.getByLabelText('Review (optional)')).toHaveValue('Too loud.')
    await userEvent.click(section.getByRole('radio', { name: '4' }))
    await userEvent.clear(section.getByLabelText('Review (optional)'))
    await userEvent.click(section.getByRole('button', { name: 'Save changes' }))

    expect(await section.findByRole('img', { name: '4 out of 5' })).toBeInTheDocument()
    expect(section.getByText(/, edited$/)).toBeInTheDocument()
    expect(section.queryByText('Too loud.')).not.toBeInTheDocument()
  })

  it('deletes the own review after a question and offers the form again', async () => {
    signedInAs('attendee')
    const state = serve(ATTENDED, [makeReview({ id: 'rv-mine', author: ANA })])
    const section = await openReviews()

    await userEvent.click(section.getByRole('button', { name: 'Delete review by Ana' }))
    expect(state.reviews).toHaveLength(1)
    await userEvent.click(section.getByRole('button', { name: 'Yes, delete review' }))

    expect(await section.findByRole('form', { name: 'Write a review' })).toBeInTheDocument()
    expect(await section.findByText('No reviews yet.')).toBeInTheDocument()
  })

  it.each([
    ['admin', 1],
    ['organizer', 0],
    ['attendee', 0],
  ] as const)('shows %s this many delete buttons on others reviews: %i', async (role, count) => {
    signedInAs(role)
    serve({}, [makeReview()])
    const section = await openReviews()
    await section.findByRole('article')

    expect(section.queryAllByRole('button', { name: 'Delete review by Marko' })).toHaveLength(count)
    expect(section.queryByRole('button', { name: /^Edit/ })).not.toBeInTheDocument()
  })

  it('loads more reviews on request', async () => {
    serve(
      {},
      Array.from({ length: 12 }, (_, i) => makeReview({ id: `rv-${i}` })),
    )
    const section = await openReviews()
    await waitFor(() => expect(section.getAllByRole('article')).toHaveLength(10))

    await userEvent.click(section.getByRole('button', { name: 'Show more reviews' }))

    await waitFor(() => expect(section.getAllByRole('article')).toHaveLength(12))
    expect(section.queryByRole('button', { name: 'Show more reviews' })).not.toBeInTheDocument()
  })
})

describe('rating on cards', () => {
  it('shows only for events that have reviews', async () => {
    server.use(
      http.get(apiUrl('/events'), () =>
        HttpResponse.json(
          eventsPage([
            makeEvent({ ...PAST, rating_avg: 4.33, rating_count: 3 }),
            makeEvent({ ...PAST, id: 'e-2', slug: 'other', title: 'Other' }),
          ]),
        ),
      ),
    )

    await renderWithProviders('/archive')

    expect(await screen.findByText('4.3 out of 5, 3 reviews')).toBeInTheDocument()
    expect(screen.getAllByText(/out of 5/)).toHaveLength(1)
  })
})
