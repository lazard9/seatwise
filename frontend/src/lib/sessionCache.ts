import type { QueryClient } from '@tanstack/react-query'

import { useAuthStore } from '../store/auth'

/**
 * Answers depend on who asked: reservations, hearts, drafts. When the user changes
 * (sign in, sign out, an expired session, another tab signing in as someone else),
 * empty every cached answer and fetch those on screen again. A new token for the
 * same user changes nothing. Returns a function that stops watching.
 */
export function resetCacheOnUserChange(queryClient: QueryClient): () => void {
  return useAuthStore.subscribe((state, previous) => {
    if (state.user?.id !== previous.user?.id) {
      void queryClient.resetQueries()
    }
  })
}
