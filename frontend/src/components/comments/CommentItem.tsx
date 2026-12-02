import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'

import {
  commentsKeys,
  createComment,
  deleteComment,
  setCommentHidden,
  updateComment,
} from '../../api/comments'
import type { Comment, EventDetail } from '../../api/types'
import { useAuthStore } from '../../store/auth'
import { apiErrorMessage } from '../../utils/apiErrors'
import { formatEventStart } from '../../utils/format'
import { permissions } from '../../utils/permissions'
import { Button } from '../ui/Button'
import { ConfirmAction } from '../ui/ConfirmAction'
import { FormError } from '../ui/FormError'
import { CommentForm } from './CommentForm'

/** One comment or reply, with the actions this viewer has. */
export function CommentItem({ event, comment }: { event: EventDetail; comment: Comment }) {
  const user = useAuthStore((state) => state.user)
  const queryClient = useQueryClient()
  const [mode, setMode] = useState<'read' | 'edit' | 'reply' | 'delete'>('read')
  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: commentsKeys.forEvent(event.id) })
  const remove = useMutation({ mutationFn: () => deleteComment(comment.id), onSuccess: refresh })
  const hide = useMutation({
    mutationFn: (hidden: boolean) => setCommentHidden(comment.id, hidden),
    onSuccess: refresh,
  })

  const { author } = comment
  if (!author) {
    return <p className="text-muted">Comment deleted</p>
  }
  const name = author.display_name
  const close = () => setMode('read')

  if (mode === 'edit') {
    return (
      <CommentForm
        eventId={event.id}
        label="Edit your comment"
        submitLabel="Save changes"
        initial={comment.body ?? ''}
        save={(body) => updateComment(comment.id, body)}
        onClose={close}
      />
    )
  }

  const mine = permissions.editOwnContent(user, author.id)
  const canReply =
    comment.parent_id === null && event.status === 'published' && permissions.comment(user)
  const failed = remove.error ?? hide.error

  return (
    <article aria-label={`Comment by ${name}`} className="grid justify-items-start gap-2">
      <p className="flex flex-wrap items-baseline gap-x-3">
        <span className="font-medium [overflow-wrap:anywhere]">{name}</span>
        <span className="eyebrow">
          {formatEventStart(comment.created_at)}
          {comment.edited_at && ', edited'}
        </span>
        {comment.is_hidden && <span className="eyebrow text-accent">Hidden from visitors</span>}
      </p>
      <p className="max-w-2xl whitespace-pre-line [overflow-wrap:anywhere]">{comment.body}</p>
      {mode === 'delete' ? (
        <ConfirmAction
          label={`Delete the comment by ${name}?`}
          question={mine ? 'Delete your comment?' : `Delete the comment by ${name}?`}
          confirmLabel="Yes, delete comment"
          busy={remove.isPending}
          onConfirm={() => remove.mutate()}
          onKeep={close}
        />
      ) : (
        <div className="flex flex-wrap gap-x-5 gap-y-2">
          {canReply && mode !== 'reply' && (
            <Button variant="text" aria-label={`Reply to ${name}`} onClick={() => setMode('reply')}>
              Reply
            </Button>
          )}
          {mine && (
            <Button variant="text" aria-label="Edit your comment" onClick={() => setMode('edit')}>
              Edit
            </Button>
          )}
          {permissions.deleteContent(user, author.id) && (
            <Button
              variant="text"
              aria-label={`Delete comment by ${name}`}
              onClick={() => setMode('delete')}
            >
              Delete
            </Button>
          )}
          {permissions.moderateComments(user, event.organizer_id) && (
            <Button
              variant="text"
              aria-label={`${comment.is_hidden ? 'Unhide' : 'Hide'} comment by ${name}`}
              disabled={hide.isPending}
              onClick={() => hide.mutate(!comment.is_hidden)}
            >
              {comment.is_hidden ? 'Unhide' : 'Hide'}
            </Button>
          )}
        </div>
      )}
      <FormError message={failed ? apiErrorMessage(failed) : undefined} />
      {mode === 'reply' && (
        <CommentForm
          eventId={event.id}
          label={`Your reply to ${name}`}
          submitLabel="Post reply"
          save={(body) => createComment(event.id, body, comment.id)}
          onClose={close}
        />
      )}
    </article>
  )
}
