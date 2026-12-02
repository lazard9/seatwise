import { zodResolver } from '@hookform/resolvers/zod'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import { useForm } from 'react-hook-form'

import { commentsKeys } from '../../api/comments'
import type { Comment } from '../../api/types'
import { apiErrorMessage } from '../../utils/apiErrors'
import { commentFormSchema, type CommentFormValues } from '../../validation/comments'
import { Button } from '../ui/Button'
import { FormError } from '../ui/FormError'
import { TextArea } from '../ui/TextArea'

interface CommentFormProps {
  eventId: string
  label: string
  submitLabel: string
  initial?: string
  save: (body: string) => Promise<Comment>
  /** Given for a form that opens on request: it takes the focus and can be closed. */
  onClose?: () => void
}

/** One form for a new comment, a reply and an edit. */
export function CommentForm({
  eventId,
  label,
  submitLabel,
  initial = '',
  save,
  onClose,
}: CommentFormProps) {
  const queryClient = useQueryClient()
  const form = useForm<CommentFormValues>({
    resolver: zodResolver(commentFormSchema),
    defaultValues: { body: initial },
  })
  const { setFocus } = form
  const opened = onClose !== undefined
  useEffect(() => {
    if (opened) {
      setFocus('body')
    }
  }, [opened, setFocus])
  const mutation = useMutation({
    mutationFn: ({ body }: CommentFormValues) => save(body),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: commentsKeys.forEvent(eventId) })
      form.reset()
      onClose?.()
    },
  })

  return (
    <form
      noValidate
      className="grid w-full max-w-xl gap-3"
      onSubmit={form.handleSubmit((values) => mutation.mutate(values))}
    >
      <TextArea
        label={label}
        rows={3}
        error={form.formState.errors.body?.message}
        {...form.register('body')}
      />
      <div className="flex flex-wrap items-center gap-5">
        <Button type="submit" disabled={mutation.isPending}>
          {mutation.isPending ? 'Saving…' : submitLabel}
        </Button>
        {onClose && (
          <Button variant="text" disabled={mutation.isPending} onClick={onClose}>
            Never mind
          </Button>
        )}
      </div>
      <FormError message={mutation.isError ? apiErrorMessage(mutation.error) : undefined} />
    </form>
  )
}
