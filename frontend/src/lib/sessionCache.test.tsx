import { screen } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { describe, expect, it } from 'vitest'

import { refreshSession } from '../api/client'
import { renderWithProviders } from '../test/renderWithProviders'
import {
  apiUrl,
  errorResponse,
  eventsPage,
  makeEvent,
  makeUser,
  server,
  signedInAs,
  tokenResponse,
} from '../test/server'

const KEY = ['reservations', 'mine', {}]

describe('cached answers and the session', () => {
  it('are dropped when the session expires', async () => {
    signedInAs('attendee')
    const { queryClient } = await renderWithProviders('/')
    queryClient.setQueryData(KEY, 'private')
    server.use(http.post(apiUrl('/auth/refresh'), () => errorResponse(401, 'NOT_AUTHENTICATED')))

    await refreshSession()

    expect(queryClient.getQueryData(KEY)).toBeUndefined()
  })

  it('are dropped when another tab signed in as someone else', async () => {
    signedInAs('attendee')
    const { queryClient } = await renderWithProviders('/')
    queryClient.setQueryData(KEY, 'private')
    signedInAs('attendee', { id: 'u-other' })

    await refreshSession()

    expect(queryClient.getQueryData(KEY)).toBeUndefined()
  })

  it('stay when the same user gets a new token', async () => {
    const user = signedInAs('attendee')
    const { queryClient } = await renderWithProviders('/')
    queryClient.setQueryData(KEY, 'private')
    server.use(
      http.post(apiUrl('/auth/refresh'), () =>
        HttpResponse.json(tokenResponse(makeUser(user), 'access-2')),
      ),
    )

    await refreshSession()

    expect(queryClient.getQueryData(KEY)).toBe('private')
  })

  it('are fetched again for the page on screen', async () => {
    signedInAs('attendee')
    let title = 'Seen by Ana'
    server.use(
      http.get(apiUrl('/events'), () => HttpResponse.json(eventsPage([makeEvent({ title })]))),
    )
    await renderWithProviders('/')
    await screen.findByText('Seen by Ana')
    title = 'Seen by a guest'
    server.use(http.post(apiUrl('/auth/refresh'), () => errorResponse(401, 'NOT_AUTHENTICATED')))

    await refreshSession()

    expect(await screen.findByText('Seen by a guest')).toBeInTheDocument()
    expect(screen.queryByText('Seen by Ana')).not.toBeInTheDocument()
  })
})
