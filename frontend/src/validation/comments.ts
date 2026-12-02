import { z } from 'zod'

// The same limit as the backend's CommentUpdate.
export const COMMENT_MAX_LENGTH = 1000

export const commentFormSchema = z.object({
  body: z
    .string()
    .trim()
    .min(1, 'Write something first.')
    .max(COMMENT_MAX_LENGTH, `At most ${COMMENT_MAX_LENGTH} characters.`),
})

export type CommentFormValues = z.infer<typeof commentFormSchema>
