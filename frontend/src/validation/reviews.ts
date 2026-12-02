import { z } from 'zod'

// The same limits as the backend's ReviewWrite.
export const RATINGS = [1, 2, 3, 4, 5] as const
export const REVIEW_TEXT_MAX_LENGTH = 2000

export const reviewFormSchema = z.object({
  // Radio buttons give strings, or null when none is chosen.
  rating: z.coerce
    .number<string | null>({ error: 'Choose a rating.' })
    .int()
    .min(1, 'Choose a rating.')
    .max(5),
  text: z
    .string()
    .trim()
    .max(REVIEW_TEXT_MAX_LENGTH, `At most ${REVIEW_TEXT_MAX_LENGTH} characters.`),
})

export type ReviewFormInput = z.input<typeof reviewFormSchema>
export type ReviewFormValues = z.output<typeof reviewFormSchema>
