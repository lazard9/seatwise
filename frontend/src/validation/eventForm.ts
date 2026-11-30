import { z } from 'zod'

import { CATEGORIES, type EventItem, type EventWrite } from '../api/types'
import { fromEventTimeInput, toEventTimeInput } from '../utils/format'

// The same limits as the backend's EventWrite. The backend stays authoritative.
export const TITLE_MAX = 120
export const DESCRIPTION_MAX = 20_000
export const TAGS_MAX = 10
export const TAG_MIN = 2
export const TAG_MAX = 30
export const PARTICIPANTS_MAX = 20
export const CAPACITY_MAX = 100_000
export const PRICE_MAX = 1_000_000

/** The words of an HTML string, for checking that a description is not only markup. */
export function htmlText(html: string): string {
  return new DOMParser().parseFromString(html, 'text/html').body.textContent?.trim() ?? ''
}

/** "  Jazz   Night " and "jazz night" are the same tag, as on the server. */
export function normalizeTag(value: string): string {
  return value.replace(/\s+/g, ' ').trim().toLowerCase()
}

const required = (what: string, max: number) =>
  z
    .string()
    .trim()
    .min(1, `Enter ${what}.`)
    .max(max, `Use at most ${max} characters.`)

const participantSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, 'Enter at least 2 characters.')
    .max(80, 'Use at most 80 characters.'),
  role: z.string().trim().max(40, 'Use at most 40 characters.'),
})

const number = (message: string) => z.number({ error: message })

/**
 * The event form. On create the start must be in the future; on edit it may already
 * have passed for an admin, and the server decides.
 */
export function eventFormSchema({ creating, now = () => new Date() }: { creating: boolean; now?: () => Date }) {
  return z
    .object({
      title: required('a title', TITLE_MAX).min(3, 'Use at least 3 characters.'),
      description: z
        .string()
        .max(DESCRIPTION_MAX, 'The description is too long.')
        .refine((html) => htmlText(html).length > 0, 'Write a description.'),
      category: z.enum(CATEGORIES, { error: 'Choose a category.' }),
      city: required('a city', 80),
      venue: required('a venue', 120),
      address: z.string().trim().max(200, 'Use at most 200 characters.'),
      starts_at: z.string().min(1, 'Choose when it starts.'),
      ends_at: z.string().min(1, 'Choose when it ends.'),
      capacity: number('Enter the number of seats.')
        .int('Use a whole number.')
        .min(1, 'At least 1 seat.')
        .max(CAPACITY_MAX, `At most ${CAPACITY_MAX} seats.`),
      price: number('Enter a price, 0 for free.')
        .min(0, 'The price cannot be negative.')
        .max(PRICE_MAX, 'The price is too high.'),
      cancellation_hours: z.union([z.literal(0), z.literal(24), z.literal(48)], {
        error: 'Choose until when reservations can be cancelled.',
      }),
      tags: z.array(z.string()).max(TAGS_MAX, `Use at most ${TAGS_MAX} tags.`),
      participants: z
        .array(participantSchema)
        .max(PARTICIPANTS_MAX, `Add at most ${PARTICIPANTS_MAX} people.`),
      image: z.string().nullable(),
    })
    .superRefine((values, ctx) => {
      if (!values.starts_at || !values.ends_at) {
        return
      }
      const starts = new Date(fromEventTimeInput(values.starts_at))
      const ends = new Date(fromEventTimeInput(values.ends_at))
      if (creating && starts <= now()) {
        ctx.addIssue({ code: 'custom', path: ['starts_at'], message: 'The start must be in the future.' })
      }
      if (ends <= starts) {
        ctx.addIssue({ code: 'custom', path: ['ends_at'], message: 'The end must be after the start.' })
      }
    })
}

export type EventFormInput = z.input<ReturnType<typeof eventFormSchema>>
export type EventFormValues = z.output<ReturnType<typeof eventFormSchema>>

/** Values of an empty form. The category stays unchosen until the organizer picks one. */
export function emptyEventForm(): EventFormInput {
  return {
    title: '',
    description: '',
    category: '' as EventFormInput['category'],
    city: '',
    venue: '',
    address: '',
    starts_at: '',
    ends_at: '',
    capacity: Number.NaN,
    price: 0,
    cancellation_hours: 0,
    tags: [],
    participants: [],
    image: null,
  }
}

export function eventToForm(event: EventItem): EventFormInput {
  return {
    title: event.title,
    description: event.description,
    category: event.category,
    city: event.city,
    venue: event.venue,
    address: event.address ?? '',
    starts_at: toEventTimeInput(event.starts_at),
    ends_at: toEventTimeInput(event.ends_at),
    capacity: event.capacity,
    price: event.price,
    cancellation_hours: event.cancellation_hours,
    tags: event.tags,
    participants: event.participants.map((p) => ({ name: p.name, role: p.role ?? '' })),
    image: event.image,
  }
}

export function formToEventWrite(values: EventFormValues): EventWrite {
  return {
    title: values.title,
    description: values.description,
    category: values.category,
    city: values.city,
    venue: values.venue,
    address: values.address || null,
    starts_at: fromEventTimeInput(values.starts_at),
    ends_at: fromEventTimeInput(values.ends_at),
    capacity: values.capacity,
    price: values.price,
    cancellation_hours: values.cancellation_hours,
    tags: values.tags,
    participants: values.participants.map((p) => ({ name: p.name, role: p.role || null })),
    image: values.image,
  }
}
