import { api } from './client'
import type { Comment, CommentThread, Page } from './types'

export const COMMENTS_PAGE_SIZE = 10

export async function listComments(eventId: string, page: number): Promise<Page<CommentThread>> {
  const { data } = await api.get<Page<CommentThread>>(
    `/events/${encodeURIComponent(eventId)}/comments`,
    { params: { page, page_size: COMMENTS_PAGE_SIZE } },
  )
  return data
}

/** Without `parentId` it starts a thread; with it, it is a reply. */
export async function createComment(
  eventId: string,
  body: string,
  parentId: string | null,
): Promise<Comment> {
  const { data } = await api.post<Comment>(`/events/${encodeURIComponent(eventId)}/comments`, {
    body,
    parent_id: parentId,
  })
  return data
}

export async function updateComment(id: string, body: string): Promise<Comment> {
  const { data } = await api.put<Comment>(`/comments/${encodeURIComponent(id)}`, { body })
  return data
}

export async function deleteComment(id: string): Promise<void> {
  await api.delete(`/comments/${encodeURIComponent(id)}`)
}

export async function setCommentHidden(id: string, hidden: boolean): Promise<Comment> {
  const action = hidden ? 'hide' : 'unhide'
  const { data } = await api.post<Comment>(`/comments/${encodeURIComponent(id)}/${action}`)
  return data
}

export const commentsKeys = {
  forEvent: (eventId: string) => ['comments', eventId] as const,
}
