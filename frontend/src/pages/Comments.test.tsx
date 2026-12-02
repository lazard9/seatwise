import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { describe, expect, it } from 'vitest'

import type { Comment, CommentThread, EventDetail } from '../api/types'
import { renderWithProviders } from '../test/renderWithProviders'
import {
  apiUrl,
  errorResponse,
  makeComment,
  makeEventDetail,
  server,
  signedInAs,
} from '../test/server'

const ANA = { id: 'u-ana', display_name: 'Ana' }

/** A small comment backend that keeps a flat list, as the database does. */
function serve(comments: Comment[] = [], overrides: Partial<EventDetail> = {}) {
  const state = { comments }
  const change = (id: unknown, changes: Partial<Comment>) => {
    state.comments = state.comments.map((c) => (c.id === id ? { ...c, ...changes } : c))
    return HttpResponse.json(state.comments.find((c) => c.id === id))
  }
  server.use(
    http.get(apiUrl('/events/by-slug/jazz-night'), () =>
      HttpResponse.json(makeEventDetail(overrides)),
    ),
    http.get(apiUrl('/events/e-1/comments'), ({ request }) => {
      const page = Number(new URL(request.url).searchParams.get('page'))
      const threads: CommentThread[] = state.comments
        .filter((c) => c.parent_id === null)
        .map((c) => ({ ...c, replies: state.comments.filter((r) => r.parent_id === c.id) }))
      return HttpResponse.json({
        items: threads.slice((page - 1) * 10, page * 10),
        total: threads.length,
        page,
        page_size: 10,
      })
    }),
    http.post(apiUrl('/events/e-1/comments'), async ({ request }) => {
      const body = (await request.json()) as Pick<Comment, 'body' | 'parent_id'>
      const created = makeComment({ id: `c-${state.comments.length + 100}`, author: ANA, ...body })
      state.comments = [created, ...state.comments]
      return HttpResponse.json(created, { status: 201 })
    }),
    http.put(apiUrl('/comments/:id'), async ({ request, params }) => {
      const { body } = (await request.json()) as { body: string }
      return change(params.id, { body, edited_at: '2026-11-26T10:00:00Z' })
    }),
    http.delete(apiUrl('/comments/:id'), ({ params }) => {
      if (state.comments.some((c) => c.parent_id === params.id)) {
        change(params.id, { author: null, body: null, is_deleted: true })
      } else {
        state.comments = state.comments.filter((c) => c.id !== params.id)
      }
      return new HttpResponse(null, { status: 204 })
    }),
    http.post(apiUrl('/comments/:id/hide'), ({ params }) => change(params.id, { is_hidden: true })),
    http.post(apiUrl('/comments/:id/unhide'), ({ params }) =>
      change(params.id, { is_hidden: false }),
    ),
  )
  return state
}

async function openComments() {
  await renderWithProviders('/events/jazz-night')
  return within(await screen.findByRole('region', { name: 'Comments' }))
}

const REPLY = makeComment({ id: 'c-2', parent_id: 'c-1', body: 'A reply.' })

describe('comments on the event page', () => {
  it('shows guests the threads and a way to sign in', async () => {
    serve([makeComment({ body: '<b>Hi</b>' }), REPLY])

    const section = await openComments()

    // Text stays text, never HTML.
    expect(await section.findByText('<b>Hi</b>')).toBeInTheDocument()
    const replies = within(section.getByRole('list', { name: 'Replies' }))
    expect(replies.getByText('A reply.')).toBeInTheDocument()
    expect(section.getByRole('link', { name: 'Sign in' })).toBeInTheDocument()
    expect(section.queryByRole('button')).not.toBeInTheDocument()
  })

  it('posts a comment and empties the form', async () => {
    signedInAs('attendee')
    serve()
    const section = await openComments()
    expect(await section.findByText('No comments yet.')).toBeInTheDocument()

    await userEvent.type(section.getByLabelText('Your comment'), 'See you there.')
    await userEvent.click(section.getByRole('button', { name: 'Post comment' }))

    const item = within(await section.findByRole('article', { name: 'Comment by Ana' }))
    expect(item.getByText('See you there.')).toBeInTheDocument()
    await waitFor(() => expect(section.getByLabelText('Your comment')).toHaveValue(''))
  })

  it('does not send an empty comment', async () => {
    signedInAs('attendee')
    const state = serve()
    const section = await openComments()

    await userEvent.click(section.getByRole('button', { name: 'Post comment' }))

    expect(await section.findByText('Write something first.')).toBeInTheDocument()
    expect(state.comments).toHaveLength(0)
  })

  it('keeps the text and says why when the server refuses', async () => {
    signedInAs('attendee')
    serve()
    server.use(
      http.post(apiUrl('/events/e-1/comments'), () => errorResponse(409, 'EVENT_CANCELLED')),
    )
    const section = await openComments()

    await userEvent.type(section.getByLabelText('Your comment'), 'Hi')
    await userEvent.click(section.getByRole('button', { name: 'Post comment' }))

    expect(await section.findByRole('alert')).toHaveTextContent('This event was cancelled.')
    expect(section.getByLabelText('Your comment')).toHaveValue('Hi')
  })

  it('replies to a comment, and offers no reply to a reply', async () => {
    signedInAs('attendee')
    const state = serve([makeComment()])
    const section = await openComments()

    await userEvent.click(await section.findByRole('button', { name: 'Reply to Marko' }))
    expect(section.getByLabelText('Your reply to Marko')).toHaveFocus()
    await userEvent.keyboard('Same here.')
    await userEvent.click(section.getByRole('button', { name: 'Post reply' }))

    const replies = within(await section.findByRole('list', { name: 'Replies' }))
    expect(replies.getByText('Same here.')).toBeInTheDocument()
    expect(replies.queryByRole('button', { name: /^Reply/ })).not.toBeInTheDocument()
    expect(state.comments[0]?.parent_id).toBe('c-1')
    await waitFor(() =>
      expect(section.queryByLabelText('Your reply to Marko')).not.toBeInTheDocument(),
    )
  })

  it('edits the own comment, starting from what is saved', async () => {
    signedInAs('attendee')
    serve([makeComment({ author: ANA, body: 'Old' })])
    const section = await openComments()

    await userEvent.click(await section.findByRole('button', { name: 'Edit your comment' }))
    const input = section.getByLabelText('Edit your comment', { selector: 'textarea' })
    expect(input).toHaveValue('Old')
    await userEvent.clear(input)
    await userEvent.type(input, 'New')
    await userEvent.click(section.getByRole('button', { name: 'Save changes' }))

    expect(await section.findByText('New', { selector: 'article p' })).toBeInTheDocument()
    expect(section.getByText(/, edited$/)).toBeInTheDocument()
  })

  it('leaves a placeholder when a deleted comment has replies', async () => {
    signedInAs('attendee')
    serve([makeComment({ author: ANA, body: 'Secret' }), REPLY])
    const section = await openComments()

    await userEvent.click(await section.findByRole('button', { name: 'Delete comment by Ana' }))
    await userEvent.click(section.getByRole('button', { name: 'Yes, delete comment' }))

    expect(await section.findByText('Comment deleted')).toBeInTheDocument()
    expect(section.queryByText('Secret')).not.toBeInTheDocument()
    expect(section.getByText('A reply.')).toBeInTheDocument()
  })

  it('lets a moderator hide and unhide', async () => {
    signedInAs('organizer', { id: 'u-org' })
    serve([makeComment()])
    const section = await openComments()

    await userEvent.click(await section.findByRole('button', { name: 'Hide comment by Marko' }))
    expect(await section.findByText('Hidden from visitors')).toBeInTheDocument()

    await userEvent.click(section.getByRole('button', { name: 'Unhide comment by Marko' }))
    await waitFor(() => expect(section.queryByText('Hidden from visitors')).not.toBeInTheDocument())
  })

  it.each([
    ['admin', 'u-ana', ['Reply', 'Delete', 'Hide']],
    ['organizer', 'u-org', ['Reply', 'Hide']],
    ['organizer', 'u-other', ['Reply']],
    ['attendee', 'u-ana', ['Reply']],
  ] as const)('gives %s (%s) the right actions on others comments', async (role, id, actions) => {
    signedInAs(role, { id })
    serve([makeComment()])
    const section = await openComments()
    const item = within(await section.findByRole('article'))

    expect(item.getAllByRole('button').map((button) => button.textContent)).toEqual(actions)
  })

  it('takes no new comments on a cancelled event but shows the old ones', async () => {
    signedInAs('attendee')
    serve([makeComment()], { status: 'cancelled' })
    const section = await openComments()

    await section.findByRole('article')
    expect(section.queryByRole('textbox')).not.toBeInTheDocument()
    expect(section.queryByRole('button', { name: /^Reply/ })).not.toBeInTheDocument()
  })

  it('is absent on a draft', async () => {
    signedInAs('admin')
    serve([], { status: 'draft' })

    await renderWithProviders('/events/jazz-night')

    await screen.findByRole('heading', { name: 'Jazz Night' })
    expect(screen.queryByRole('region', { name: 'Comments' })).not.toBeInTheDocument()
  })

  it('loads more threads on request', async () => {
    serve(Array.from({ length: 12 }, (_, i) => makeComment({ id: `c-${i}` })))
    const section = await openComments()
    await waitFor(() => expect(section.getAllByRole('article')).toHaveLength(10))

    await userEvent.click(section.getByRole('button', { name: 'Show more comments' }))

    await waitFor(() => expect(section.getAllByRole('article')).toHaveLength(12))
  })
})
