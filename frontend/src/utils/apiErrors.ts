import { isAxiosError } from 'axios'

import type { ApiErrorBody } from '../api/types'

function isErrorBody(value: unknown): value is ApiErrorBody {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as Record<string, unknown>).code === 'string' &&
    typeof (value as Record<string, unknown>).detail === 'string'
  )
}

/** The domain error `code`, or undefined for network errors and validation (422) errors. */
export function apiErrorCode(error: unknown): string | undefined {
  if (isAxiosError(error) && isErrorBody(error.response?.data)) {
    return error.response.data.code
  }
  return undefined
}

/** Messages for the codes the UI shows. Everything else gets a generic message. */
const MESSAGES: Record<string, string> = {
  INVALID_CREDENTIALS: 'Email or password is incorrect.',
  EMAIL_TAKEN: 'An account with this email already exists.',
  CANNOT_CHANGE_OWN_ROLE: 'You cannot change your own role.',
  USER_NOT_FOUND: 'This user no longer exists.',
  FORBIDDEN_ROLE: 'You do not have permission to do this.',
  EVENT_NOT_FOUND: 'This event no longer exists.',
  NOT_EVENT_OWNER: 'Only the organizer of this event can change it.',
  EVENT_PAST: 'This event has ended and can no longer be changed.',
  EVENT_CANCELLED: 'This event was cancelled.',
  INVALID_TRANSITION: 'The event changed in the meantime. Reload the page.',
  STARTS_IN_PAST: 'The start must be in the future.',
  CAPACITY_BELOW_SEATS_TAKEN: 'There are more seats reserved than this.',
  SLUG_UNAVAILABLE: 'Could not make a link from this title. Change the title a little.',
  UNKNOWN_IMAGE: 'The image is no longer available. Upload it again.',
  IMAGE_NOT_OWNED: 'This image was uploaded by someone else.',
  FILE_TOO_LARGE: 'The image is larger than 5 MB.',
  UNSUPPORTED_IMAGE_TYPE: 'Use a JPEG, PNG or WebP image.',
  INVALID_IMAGE: 'The file could not be read as an image.',
  IMAGE_TOO_LARGE: 'The image has too many pixels. Use a smaller one.',
  EMPTY_FILE: 'The file is empty.',
  EVENT_FULL: 'Not enough seats are left for this many.',
  ALREADY_RESERVED: 'You already have a reservation for this event.',
  EVENT_STARTED: 'This event has already started.',
  EVENT_NOT_PUBLISHED: 'This event is not published yet.',
  OWN_EVENT: 'Organizers cannot reserve or review their own events.',
  RESERVATION_NOT_FOUND: 'This reservation no longer exists.',
  ALREADY_CANCELLED: 'This reservation is already cancelled.',
  EVENT_NOT_ENDED: 'You can write a review after the event has ended.',
  NOT_ATTENDED: 'Only people who had a reservation can write a review.',
  ALREADY_REVIEWED: 'You already reviewed this event. Reload the page to see your review.',
  REVIEW_NOT_FOUND: 'This review no longer exists.',
  NOT_REVIEW_AUTHOR: 'Only the author can change this review.',
  COMMENT_NOT_FOUND: 'This comment no longer exists.',
  NOT_COMMENT_AUTHOR: 'Only the author can change this comment.',
  NOT_COMMENT_MODERATOR: 'Only the organizer of this event can moderate its comments.',
  REPLY_TO_REPLY: 'Replies cannot be answered.',
  CANCELLATION_CLOSED: 'The deadline for cancelling this reservation has passed.',
}

export function apiErrorMessage(error: unknown): string {
  const code = apiErrorCode(error)
  if (code && code in MESSAGES) {
    return MESSAGES[code] ?? ''
  }
  if (isAxiosError(error) && !error.response) {
    return 'Cannot reach the server. Check your connection and try again.'
  }
  return 'Something went wrong. Please try again.'
}
