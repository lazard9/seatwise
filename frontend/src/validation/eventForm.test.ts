import { describe, expect, it } from 'vitest'

import { makeEvent } from '../test/server'
import {
  type EventFormInput,
  eventFormSchema,
  eventToForm,
  formToEventWrite,
  normalizeTag,
} from './eventForm'

const NOW = new Date('2026-11-30T12:00:00Z')

function valid(overrides: Partial<EventFormInput> = {}): EventFormInput {
  return {
    title: 'Jazz Night',
    description: '<p>Live jazz.</p>',
    category: 'music',
    city: 'Novi Sad',
    venue: 'Studio M',
    address: '',
    starts_at: '2026-12-12T20:00',
    ends_at: '2026-12-12T23:00',
    capacity: 200,
    price: 1500,
    cancellation_hours: 0,
    tags: [],
    participants: [],
    image: null,
    ...overrides,
  }
}

function errorsOf(values: EventFormInput, creating = true): Record<string, string> {
  const result = eventFormSchema({ creating, now: () => NOW }).safeParse(values)
  if (result.success) return {}
  return Object.fromEntries(result.error.issues.map((i) => [i.path.join('.'), i.message]))
}

describe('event form schema', () => {
  it('accepts a complete event', () => {
    expect(errorsOf(valid())).toEqual({})
  })

  it.each([
    ['title', { title: 'ab' }, 'Use at least 3 characters.'],
    ['title', { title: 'x'.repeat(121) }, 'Use at most 120 characters.'],
    ['description', { description: '<p> </p>' }, 'Write a description.'],
    ['category', { category: '' as EventFormInput['category'] }, 'Choose a category.'],
    ['city', { city: '  ' }, 'Enter a city.'],
    ['venue', { venue: '' }, 'Enter a venue.'],
    ['capacity', { capacity: Number.NaN }, 'Enter the number of seats.'],
    ['capacity', { capacity: 0 }, 'At least 1 seat.'],
    ['capacity', { capacity: 2.5 }, 'Use a whole number.'],
    ['price', { price: -1 }, 'The price cannot be negative.'],
    ['participants.0.name', { participants: [{ name: 'A', role: '' }] }, 'Enter at least 2 characters.'],
    ['starts_at', { starts_at: '' }, 'Choose when it starts.'],
  ])('rejects a bad %s', (path, overrides, message) => {
    expect(errorsOf(valid(overrides))[path]).toBe(message)
  })

  it('needs the end after the start', () => {
    expect(errorsOf(valid({ ends_at: '2026-12-12T20:00' })).ends_at).toBe(
      'The end must be after the start.',
    )
  })

  it('needs a future start on create, but not on edit', () => {
    const past = valid({ starts_at: '2026-11-01T20:00', ends_at: '2026-11-01T22:00' })
    expect(errorsOf(past, true).starts_at).toBe('The start must be in the future.')
    expect(errorsOf(past, false)).toEqual({})
  })
})

describe('form values and the API body', () => {
  it('sends Belgrade times as UTC and blanks as null', () => {
    const values = eventFormSchema({ creating: true, now: () => NOW }).parse(
      valid({
        title: '  Jazz Night ',
        participants: [{ name: 'Ana', role: '' }, { name: 'Marko', role: 'speaker' }],
      }),
    )

    const body = formToEventWrite(values)

    expect(body.title).toBe('Jazz Night')
    expect(body.starts_at).toBe('2026-12-12T19:00:00.000Z')
    expect(body.address).toBeNull()
    expect(body.participants).toEqual([
      { name: 'Ana', role: null },
      { name: 'Marko', role: 'speaker' },
    ])
  })

  it('fills the form from an event in Belgrade time', () => {
    const form = eventToForm(
      makeEvent({ starts_at: '2026-12-12T19:00:00Z', participants: [{ name: 'Ana', role: null, key: 'ana' }] }),
    )
    expect(form.starts_at).toBe('2026-12-12T20:00')
    expect(form.address).toBe('')
    expect(form.participants).toEqual([{ name: 'Ana', role: '' }])
  })

  it('normalizes tags the way the server does', () => {
    expect(normalizeTag('  Jazz   Night ')).toBe('jazz night')
  })
})
