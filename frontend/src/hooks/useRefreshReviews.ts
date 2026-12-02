import { useQueryClient } from '@tanstack/react-query'

import { eventsKeys } from '../api/events'
import { favoritesKeys } from '../api/favorites'
import { reviewsKeys } from '../api/reviews'
import type { EventItem } from '../api/types'

/** After a review changes: the list, the event's rating, and the rating on cards. */
export function useRefreshReviews(event: Pick<EventItem, 'id' | 'slug'>) {
  const queryClient = useQueryClient()
  return async () => {
    await Promise.all(
      [
        reviewsKeys.forEvent(event.id),
        eventsKeys.bySlug(event.slug),
        eventsKeys.lists,
        favoritesKeys.all,
      ].map((queryKey) => queryClient.invalidateQueries({ queryKey })),
    )
  }
}
