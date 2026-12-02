import { useInfiniteQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'

import { commentsKeys, createComment, listComments } from '../../api/comments'
import type { EventDetail } from '../../api/types'
import { useAuthStore } from '../../store/auth'
import { apiErrorMessage } from '../../utils/apiErrors'
import { permissions } from '../../utils/permissions'
import { Button } from '../ui/Button'
import { FormError } from '../ui/FormError'
import { CommentForm } from './CommentForm'
import { CommentItem } from './CommentItem'

/** Comments of an event. A cancelled event keeps its comments and takes no new ones. */
export function CommentsSection({ event }: { event: EventDetail }) {
  const user = useAuthStore((state) => state.user)
  if (event.status === 'draft') {
    return null
  }
  return (
    <section aria-labelledby="comments-heading" className="grid gap-6 border-t border-ink pt-4">
      <h2 id="comments-heading" className="display text-h2">
        Comments
      </h2>
      {event.status === 'published' &&
        (permissions.comment(user) ? (
          <CommentForm
            eventId={event.id}
            label="Your comment"
            submitLabel="Post comment"
            save={(body) => createComment(event.id, body, null)}
          />
        ) : (
          <p>
            <Link
              to="/login"
              search={{ redirect: `/events/${event.slug}` }}
              className="text-accent underline underline-offset-4"
            >
              Sign in
            </Link>{' '}
            to comment.
          </p>
        ))}
      <Threads event={event} />
    </section>
  )
}

function Threads({ event }: { event: EventDetail }) {
  const query = useInfiniteQuery({
    queryKey: commentsKeys.forEvent(event.id),
    queryFn: ({ pageParam }) => listComments(event.id, pageParam),
    initialPageParam: 1,
    getNextPageParam: (last) =>
      last.page * last.page_size < last.total ? last.page + 1 : undefined,
  })

  if (query.isPending) {
    return <p className="eyebrow">Loading comments</p>
  }
  if (!query.data) {
    return <FormError message={apiErrorMessage(query.error)} />
  }
  const threads = query.data.pages.flatMap((page) => page.items)
  if (threads.length === 0) {
    return <p className="text-muted">No comments yet.</p>
  }
  return (
    <>
      <ul className="grid gap-6">
        {threads.map((thread) => (
          <li key={thread.id} className="grid gap-4 border-t border-rule pt-4">
            <CommentItem event={event} comment={thread} />
            {thread.replies.length > 0 && (
              <ul aria-label="Replies" className="grid gap-4 border-l border-rule pl-4 sm:ml-4">
                {thread.replies.map((reply) => (
                  <li key={reply.id}>
                    <CommentItem event={event} comment={reply} />
                  </li>
                ))}
              </ul>
            )}
          </li>
        ))}
      </ul>
      {query.hasNextPage && (
        <Button
          variant="secondary"
          className="justify-self-start"
          disabled={query.isFetchingNextPage}
          onClick={() => query.fetchNextPage()}
        >
          {query.isFetchingNextPage ? 'Loading…' : 'Show more comments'}
        </Button>
      )}
      <FormError message={query.isError ? apiErrorMessage(query.error) : undefined} />
    </>
  )
}
