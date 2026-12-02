import { useMutation } from '@tanstack/react-query'
import { useState } from 'react'

import { deleteReview } from '../../api/reviews'
import type { EventDetail, Review } from '../../api/types'
import { useRefreshReviews } from '../../hooks/useRefreshReviews'
import { useAuthStore } from '../../store/auth'
import { apiErrorMessage } from '../../utils/apiErrors'
import { formatEventStart } from '../../utils/format'
import { permissions } from '../../utils/permissions'
import { Button } from '../ui/Button'
import { ConfirmAction } from '../ui/ConfirmAction'
import { FormError } from '../ui/FormError'
import { ReviewForm } from './ReviewForm'
import { Stars } from './Stars'

/** One review, with edit for its author and delete for its author and admins. */
export function ReviewItem({ event, review }: { event: EventDetail; review: Review }) {
  const user = useAuthStore((state) => state.user)
  const [mode, setMode] = useState<'read' | 'edit' | 'delete'>('read')
  const refresh = useRefreshReviews(event)
  const remove = useMutation({ mutationFn: () => deleteReview(review.id), onSuccess: refresh })
  const name = review.author.display_name
  const mine = permissions.editOwnContent(user, review.author.id)

  if (mode === 'edit') {
    return <ReviewForm event={event} review={review} onDone={() => setMode('read')} />
  }
  return (
    <article aria-label={`Review by ${name}`} className="grid justify-items-start gap-2">
      <p className="flex flex-wrap items-baseline gap-x-3">
        <Stars rating={review.rating} />
        <span className="font-medium [overflow-wrap:anywhere]">{name}</span>
        <span className="eyebrow">
          {formatEventStart(review.created_at)}
          {review.updated_at !== review.created_at && ', edited'}
        </span>
      </p>
      {review.text && (
        <p className="max-w-2xl whitespace-pre-line [overflow-wrap:anywhere]">{review.text}</p>
      )}
      {mode === 'delete' ? (
        <ConfirmAction
          label={`Delete the review by ${name}?`}
          question={mine ? 'Delete your review?' : `Delete the review by ${name}?`}
          confirmLabel="Yes, delete review"
          busy={remove.isPending}
          onConfirm={() => remove.mutate()}
          onKeep={() => setMode('read')}
        />
      ) : (
        <div className="flex gap-5">
          {mine && (
            <Button variant="text" aria-label="Edit your review" onClick={() => setMode('edit')}>
              Edit
            </Button>
          )}
          {permissions.deleteContent(user, review.author.id) && (
            <Button
              variant="text"
              aria-label={`Delete review by ${name}`}
              onClick={() => setMode('delete')}
            >
              Delete
            </Button>
          )}
        </div>
      )}
      <FormError message={remove.isError ? apiErrorMessage(remove.error) : undefined} />
    </article>
  )
}
