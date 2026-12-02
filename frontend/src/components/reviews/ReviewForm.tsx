import { zodResolver } from '@hookform/resolvers/zod'
import { useMutation } from '@tanstack/react-query'
import { useId } from 'react'
import { useForm } from 'react-hook-form'

import { createReview, updateReview } from '../../api/reviews'
import type { EventDetail, Review } from '../../api/types'
import { useRefreshReviews } from '../../hooks/useRefreshReviews'
import { apiErrorMessage } from '../../utils/apiErrors'
import {
  RATINGS,
  type ReviewFormInput,
  reviewFormSchema,
  type ReviewFormValues,
} from '../../validation/reviews'
import { Button } from '../ui/Button'
import { FormError } from '../ui/FormError'

interface ReviewFormProps {
  event: EventDetail
  /** The review to edit; without it the form creates one. */
  review?: Review
  onDone?: () => void
}

export function ReviewForm({ event, review, onDone }: ReviewFormProps) {
  const id = useId()
  const refresh = useRefreshReviews(event)
  const form = useForm<ReviewFormInput, unknown, ReviewFormValues>({
    resolver: zodResolver(reviewFormSchema),
    defaultValues: { rating: review ? String(review.rating) : null, text: review?.text ?? '' },
  })
  const save = useMutation({
    mutationFn: ({ rating, text }: ReviewFormValues) => {
      const body = { rating, text: text || null }
      return review ? updateReview(review.id, body) : createReview(event.id, body)
    },
    onSuccess: async () => {
      await refresh()
      onDone?.()
    },
  })
  const { errors } = form.formState

  return (
    <form
      noValidate
      aria-label={review ? 'Edit your review' : 'Write a review'}
      className="grid max-w-xl gap-4"
      onSubmit={form.handleSubmit((values) => save.mutate(values))}
    >
      <fieldset
        className="grid gap-1"
        aria-describedby={errors.rating ? `${id}-rating-error` : undefined}
      >
        <legend className="text-sm font-medium text-ink">Rating</legend>
        <div className="flex flex-wrap gap-x-5">
          {RATINGS.map((rating) => (
            <label key={rating} className="flex min-h-11 cursor-pointer items-center gap-2">
              <input
                type="radio"
                value={rating}
                className="size-4 accent-accent"
                {...form.register('rating')}
              />
              {rating}
            </label>
          ))}
        </div>
        <p className="text-sm text-muted">1 is poor, 5 is excellent.</p>
        {errors.rating && (
          <p id={`${id}-rating-error`} className="text-sm text-danger">
            {errors.rating.message}
          </p>
        )}
      </fieldset>
      <div className="flex flex-col gap-1">
        <label htmlFor={id} className="text-sm font-medium text-ink">
          Review (optional)
        </label>
        <textarea
          id={id}
          rows={4}
          aria-invalid={errors.text ? true : undefined}
          aria-describedby={errors.text ? `${id}-text-error` : undefined}
          className="border border-rule bg-transparent px-3 py-2 text-ink aria-invalid:border-danger"
          {...form.register('text')}
        />
        {errors.text && (
          <p id={`${id}-text-error`} className="text-sm text-danger">
            {errors.text.message}
          </p>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-5">
        <Button type="submit" disabled={save.isPending}>
          {save.isPending ? 'Saving…' : review ? 'Save changes' : 'Post review'}
        </Button>
        {review && (
          <Button variant="text" disabled={save.isPending} onClick={onDone}>
            Keep as it was
          </Button>
        )}
      </div>
      <FormError message={save.isError ? apiErrorMessage(save.error) : undefined} />
    </form>
  )
}
