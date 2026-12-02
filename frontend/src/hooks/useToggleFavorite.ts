import { type QueryClient, useMutation, useQueryClient } from '@tanstack/react-query'

import { eventsKeys } from '../api/events'
import { addFavorite, favoritesKeys, removeFavorite } from '../api/favorites'
import type { EventDetail, EventItem, Page } from '../api/types'

// Every query whose data shows a heart.
const PAGES = [eventsKeys.lists, favoritesKeys.all]
const SHOWN = [...PAGES, eventsKeys.slugs]
const MUTATION_KEY = ['favorite']

function setFavorite(queryClient: QueryClient, id: string, saved: boolean) {
  const mark = <T extends EventItem>(event: T): T =>
    event.id === id ? { ...event, is_favorite: saved } : event
  for (const queryKey of PAGES) {
    queryClient.setQueriesData<Page<EventItem>>(
      { queryKey },
      (page) => page && { ...page, items: page.items.map(mark) },
    )
  }
  queryClient.setQueriesData<EventDetail>(
    { queryKey: eventsKeys.slugs },
    (event) => event && mark(event),
  )
}

/** Save or forget an event. The heart changes at once and goes back if the server refuses. */
export function useToggleFavorite(eventId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: MUTATION_KEY,
    // Quick clicks on one heart reach the server one by one, in order.
    scope: { id: `favorite-${eventId}` },
    mutationFn: (saved: boolean) => (saved ? addFavorite(eventId) : removeFavorite(eventId)),
    onMutate: async (saved) => {
      // An answer already on its way would put the old heart back.
      await Promise.all(SHOWN.map((queryKey) => queryClient.cancelQueries({ queryKey })))
      setFavorite(queryClient, eventId, saved)
    },
    // Only this event goes back, so hearts changed in the meantime stay.
    onError: (_error, saved) => setFavorite(queryClient, eventId, !saved),
    onSettled: async () => {
      // While another heart is still being saved, its own end refreshes everything.
      if (queryClient.isMutating({ mutationKey: MUTATION_KEY }) === 1) {
        await Promise.all(SHOWN.map((queryKey) => queryClient.invalidateQueries({ queryKey })))
      }
    },
  })
}
