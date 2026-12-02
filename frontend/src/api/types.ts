// Shapes of the backend API. Field names follow the API (snake_case) on purpose,
// so a response can be used as it arrives.

export const ROLES = ['admin', 'organizer', 'attendee'] as const
export type Role = (typeof ROLES)[number]

export interface User {
  id: string
  email: string
  display_name: string
  role: Role
  created_at: string
}

export interface TokenResponse {
  access_token: string
  token_type: 'bearer'
  expires_in: number
  user: User
}

export interface Page<T> {
  items: T[]
  total: number
  page: number
  page_size: number
}

/** Body of every domain error. Branch on `code`, never on `detail`. */
export interface ApiErrorBody {
  detail: string
  code: string
}

export const CATEGORIES = [
  'music',
  'theatre',
  'talk',
  'workshop',
  'sport',
  'festival',
  'other',
] as const
export type Category = (typeof CATEGORIES)[number]

export const EVENT_STATUSES = ['draft', 'published', 'cancelled'] as const
export type EventStatus = (typeof EVENT_STATUSES)[number]

/** Hours before the start until which reservations can be cancelled; 0 means until the start. */
export const CANCELLATION_HOURS = [0, 24, 48] as const
export type CancellationHours = (typeof CANCELLATION_HOURS)[number]

export const EVENT_SORTS = [
  'soonest',
  'latest',
  'newest',
  'price_asc',
  'price_desc',
  'rating_desc',
] as const
export type EventSort = (typeof EVENT_SORTS)[number]

export interface Participant {
  name: string
  role: string | null
  /** Made from the name; the person filter uses it. */
  key: string
}

export interface EventItem {
  id: string
  title: string
  slug: string
  /** HTML, cleaned by the server. Clean it again before rendering. */
  description: string
  category: Category
  city: string
  venue: string
  address: string | null
  starts_at: string
  ends_at: string
  capacity: number
  seats_taken: number
  seats_left: number
  /** In RSD; 0 means free. */
  price: number
  cancellation_hours: CancellationHours
  tags: string[]
  participants: Participant[]
  image: string | null
  status: EventStatus
  organizer_id: string
  organizer_name: string
  rating_avg: number
  rating_count: number
  is_past: boolean
  /** Saved by the caller; false for guests. */
  is_favorite: boolean
  created_at: string
  updated_at: string
}

/** What create, edit, publish and cancel return: the event without the caller's own fields. */
export type ChangedEvent = Omit<EventItem, 'is_favorite'>

/** Body of POST /events and PUT /events/{id}. The backend owns every other field. */
export interface EventWrite {
  title: string
  description: string
  category: Category
  city: string
  venue: string
  address: string | null
  /** UTC, with an offset. */
  starts_at: string
  ends_at: string
  capacity: number
  price: number
  cancellation_hours: CancellationHours
  tags: string[]
  participants: { name: string; role: string | null }[]
  /** A URL from POST /images, or null for the category motif. */
  image: string | null
}

/** The caller's confirmed reservation for an event. */
export interface MyReservationRef {
  id: string
  seats: number
}

/** One event as the event page gets it: adds what only the signed-in caller sees. */
export interface EventDetail extends EventItem {
  my_reservation: MyReservationRef | null
  my_review: Review | null
}

export interface Review {
  id: string
  event_id: string
  author: { id: string; display_name: string }
  /** 1 to 5. */
  rating: number
  /** Plain text. */
  text: string | null
  created_at: string
  updated_at: string
}

export interface Comment {
  id: string
  event_id: string
  /** Null for a comment that starts a thread. */
  parent_id: string | null
  /** Null, like `body`, for a deleted comment kept for its replies. */
  author: { id: string; display_name: string } | null
  /** Plain text. */
  body: string | null
  is_deleted: boolean
  /** Only moderators ever receive a hidden comment. */
  is_hidden: boolean
  edited_at: string | null
  created_at: string
}

export interface CommentThread extends Comment {
  replies: Comment[]
}

/** Body of POST /events/{id}/reviews and PUT /reviews/{id}. */
export type ReviewWrite = Pick<Review, 'rating' | 'text'>

export const RESERVATION_STATUSES = ['confirmed', 'cancelled'] as const
export type ReservationStatus = (typeof RESERVATION_STATUSES)[number]
export type CancelledBy = 'user' | 'organizer' | 'system'

export interface Reservation {
  id: string
  event_id: string
  seats: number
  status: ReservationStatus
  created_at: string
  cancelled_at: string | null
  cancelled_by: CancelledBy | null
}

/** A reservation in "my reservations", with what the list shows about its event. */
export interface MyReservation extends Reservation {
  event: Pick<
    EventItem,
    | 'id'
    | 'title'
    | 'slug'
    | 'category'
    | 'city'
    | 'venue'
    | 'starts_at'
    | 'ends_at'
    | 'image'
    | 'status'
    | 'is_past'
    | 'cancellation_hours'
  >
}

/** A row in the organizer's list for one event. */
export interface EventReservation extends Reservation {
  user: { id: string; display_name: string; email: string }
}
