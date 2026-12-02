import { api } from './client'
import type { Page, Review, ReviewWrite } from './types'

export const REVIEWS_PAGE_SIZE = 10

export async function listReviews(eventId: string, page: number): Promise<Page<Review>> {
  const { data } = await api.get<Page<Review>>(`/events/${encodeURIComponent(eventId)}/reviews`, {
    params: { page, page_size: REVIEWS_PAGE_SIZE },
  })
  return data
}

export async function createReview(eventId: string, body: ReviewWrite): Promise<Review> {
  const { data } = await api.post<Review>(`/events/${encodeURIComponent(eventId)}/reviews`, body)
  return data
}

export async function updateReview(id: string, body: ReviewWrite): Promise<Review> {
  const { data } = await api.put<Review>(`/reviews/${encodeURIComponent(id)}`, body)
  return data
}

export async function deleteReview(id: string): Promise<void> {
  await api.delete(`/reviews/${encodeURIComponent(id)}`)
}

export const reviewsKeys = {
  forEvent: (eventId: string) => ['reviews', eventId] as const,
}
