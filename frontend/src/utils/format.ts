import type { CancellationHours, Category, EventItem } from '../api/types'

/** Events happen in Serbia, so their times are shown in Belgrade time wherever you are. */
export const EVENT_TIME_ZONE = 'Europe/Belgrade'

const priceFormat = new Intl.NumberFormat('sr-RS', { maximumFractionDigits: 2 })

/** `Free` for 0, otherwise the amount in RSD with Serbian digit grouping: `1.500 RSD`. */
export function formatPrice(price: number): string {
  return price === 0 ? 'Free' : `${priceFormat.format(price)} RSD`
}

const dayFormat = new Intl.DateTimeFormat('en-GB', {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
  timeZone: EVENT_TIME_ZONE,
})
const dayWithYearFormat = new Intl.DateTimeFormat('en-GB', {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: EVENT_TIME_ZONE,
})
const timeFormat = new Intl.DateTimeFormat('en-GB', {
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
  timeZone: EVENT_TIME_ZONE,
})
const yearFormat = new Intl.DateTimeFormat('en-GB', { year: 'numeric', timeZone: EVENT_TIME_ZONE })

function day(date: Date, now: Date): string {
  // The year only when it is not this year.
  const sameYear = yearFormat.format(date) === yearFormat.format(now)
  return (sameYear ? dayFormat : dayWithYearFormat).format(date).replace(',', '')
}

/** `Fri 12 Dec · 20:00`, for cards. */
export function formatEventStart(iso: string, now = new Date()): string {
  const date = new Date(iso)
  return `${day(date, now)} · ${timeFormat.format(date)}`
}

/** `Fri 12 Dec 2026, 20:00 to 23:00`, or both days when the event runs past midnight. */
export function formatEventRange(startIso: string, endIso: string): string {
  const start = new Date(startIso)
  const end = new Date(endIso)
  const startDay = dayWithYearFormat.format(start).replace(',', '')
  const endDay = dayWithYearFormat.format(end).replace(',', '')
  if (startDay === endDay) {
    return `${startDay}, ${timeFormat.format(start)} to ${timeFormat.format(end)}`
  }
  return `${startDay}, ${timeFormat.format(start)} to ${endDay}, ${timeFormat.format(end)}`
}

/** `4.3 out of 5, 3 reviews`. Only for events that have reviews. */
export function formatRating(event: Pick<EventItem, 'rating_avg' | 'rating_count'>): string {
  const reviews = event.rating_count === 1 ? '1 review' : `${event.rating_count} reviews`
  return `${event.rating_avg.toFixed(1)} out of 5, ${reviews}`
}

/** The cancellation rule of an event, as the event page and the form say it. */
export const CANCELLATION_LABELS: Record<CancellationHours, string> = {
  0: 'Until the event starts',
  24: 'Up to 24 hours before the start',
  48: 'Up to 48 hours before the start',
}

export const CATEGORY_LABELS: Record<Category, string> = {
  music: 'Music',
  theatre: 'Theatre',
  talk: 'Talks',
  workshop: 'Workshops',
  sport: 'Sport',
  festival: 'Festivals',
  other: 'Other',
}

/** Singular, for one event: `Talk`, not `Talks`. */
export const CATEGORY_NAMES: Record<Category, string> = {
  music: 'Music',
  theatre: 'Theatre',
  talk: 'Talk',
  workshop: 'Workshop',
  sport: 'Sport',
  festival: 'Festival',
  other: 'Other',
}

/** Start of a local calendar day as an ISO time with an offset, for `date_from`. */
export function startOfDayIso(day: string): string {
  return new Date(`${day}T00:00:00`).toISOString()
}

/** End of a local calendar day, for `date_to`. */
export function endOfDayIso(day: string): string {
  return new Date(`${day}T23:59:59.999`).toISOString()
}

const wallClockFormat = new Intl.DateTimeFormat('en-CA', {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
  timeZone: EVENT_TIME_ZONE,
})

/** Belgrade wall-clock parts of an instant, as milliseconds of the same reading in UTC. */
function wallClockAsUtc(ms: number): number {
  const parts = Object.fromEntries(
    wallClockFormat.formatToParts(new Date(ms)).map((part) => [part.type, part.value]),
  )
  return Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
    Number(parts.hour),
    Number(parts.minute),
  )
}

/** An instant as the value of a `datetime-local` input in Belgrade time: `2026-12-12T20:00`. */
export function toEventTimeInput(iso: string): string {
  return new Date(wallClockAsUtc(new Date(iso).getTime())).toISOString().slice(0, 16)
}

/**
 * A `datetime-local` value read as Belgrade time, as a UTC ISO string. The form shows
 * event times the way the event page does, wherever the organizer is.
 */
export function fromEventTimeInput(value: string): string {
  const reading = new Date(`${value}:00Z`).getTime()
  // The offset at a first guess, then again at the corrected instant, which settles
  // the two days a year when Belgrade moves its clocks.
  let instant = reading - (wallClockAsUtc(reading) - reading)
  instant = reading - (wallClockAsUtc(instant) - instant)
  return new Date(instant).toISOString()
}

/** The last moment a reservation can be cancelled: the start minus the event's hours. */
export function cancellationDeadline(startsAt: string, hours: number): Date {
  return new Date(new Date(startsAt).getTime() - hours * 60 * 60 * 1000)
}
