import { api } from './client'
import type { EventItem, Page } from './types'

export interface FavoritesParams {
  when?: 'upcoming' | 'past' | undefined
  page?: number | undefined
  page_size?: number | undefined
}

/** Idempotent: saving a saved event changes nothing. */
export async function addFavorite(eventId: string): Promise<void> {
  await api.put(`/me/favorites/${encodeURIComponent(eventId)}`)
}

export async function removeFavorite(eventId: string): Promise<void> {
  await api.delete(`/me/favorites/${encodeURIComponent(eventId)}`)
}

export async function listFavorites(params: FavoritesParams): Promise<Page<EventItem>> {
  const { data } = await api.get<Page<EventItem>>('/me/favorites', { params })
  return data
}

export const favoritesKeys = {
  all: ['favorites'] as const,
  list: (params: FavoritesParams) => ['favorites', params] as const,
}
