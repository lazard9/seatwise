import { useInfiniteQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'

import { listReviews, reviewsKeys } from '../../api/reviews'
import type { EventDetail } from '../../api/types'
import { useAuthStore } from '../../store/auth'
import { apiErrorMessage } from '../../utils/apiErrors'
import { formatRating } from '../../utils/format'
import { permissions } from '../../utils/permissions'
import { Button } from '../ui/Button'
import { FormError } from '../ui/FormError'
import { ReviewForm } from './ReviewForm'
import { ReviewItem } from './ReviewItem'

/** Reviews of an ended event: the caller's own or the form first, then everyone else's. */
export function ReviewsSection({ event }: { event: EventDetail }) {
  // A cancelled event keeps the reviews it already had, and takes no new ones.
  const open = event.status === 'published' && event.is_past
  if (!open && event.rating_count === 0) {
    return null
  }
  return (
    <section aria-labelledby="reviews-heading" className="grid gap-6 border-t border-ink pt-4">
      <div className="flex flex-wrap items-baseline gap-x-4">
        <h2 id="reviews-heading" className="display text-h2">
          Reviews
        </h2>
        {event.rating_count > 0 && <p className="text-h3 tabular-nums">{formatRating(event)}</p>}
      </div>
      {event.my_review ? (
        <ReviewItem key={event.my_review.id} event={event} review={event.my_review} />
      ) : (
        open && <WriteReview event={event} />
      )}
      <OtherReviews event={event} />
    </section>
  )
}

function WriteReview({ event }: { event: EventDetail }) {
  const user = useAuthStore((state) => state.user)
  if (!user) {
    return (
      <p>
        Were you there?{' '}
        <Link
          to="/login"
          search={{ redirect: `/events/${event.slug}` }}
          className="text-accent underline underline-offset-4"
        >
          Sign in
        </Link>{' '}
        to write a review.
      </p>
    )
  }
  if (!permissions.review(user, event.organizer_id)) {
    return null
  }
  if (!event.my_reservation) {
    return <p className="text-muted">Only people who had a reservation can write a review.</p>
  }
  return <ReviewForm event={event} />
}

function OtherReviews({ event }: { event: EventDetail }) {
  const query = useInfiniteQuery({
    queryKey: reviewsKeys.forEvent(event.id),
    queryFn: ({ pageParam }) => listReviews(event.id, pageParam),
    initialPageParam: 1,
    getNextPageParam: (last) =>
      last.page * last.page_size < last.total ? last.page + 1 : undefined,
  })

  if (query.isPending) {
    return <p className="eyebrow">Loading reviews</p>
  }
  if (!query.data) {
    return <FormError message={apiErrorMessage(query.error)} />
  }
  if (query.data.pages[0]?.total === 0) {
    return <p className="text-muted">No reviews yet.</p>
  }
  const others = query.data.pages
    .flatMap((page) => page.items)
    .filter((review) => review.id !== event.my_review?.id)
  return (
    <>
      {others.length > 0 && (
        <ul className="grid gap-6">
          {others.map((review) => (
            <li key={review.id} className="border-t border-rule pt-4">
              <ReviewItem event={event} review={review} />
            </li>
          ))}
        </ul>
      )}
      {query.hasNextPage && (
        <Button
          variant="secondary"
          className="justify-self-start"
          disabled={query.isFetchingNextPage}
          onClick={() => query.fetchNextPage()}
        >
          {query.isFetchingNextPage ? 'Loading…' : 'Show more reviews'}
        </Button>
      )}
      <FormError message={query.isError ? apiErrorMessage(query.error) : undefined} />
    </>
  )
}
