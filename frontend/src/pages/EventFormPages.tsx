import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { getRouteApi, Link, useNavigate } from '@tanstack/react-router'
import { useMemo } from 'react'

import { createEvent, eventsKeys, getEvent, updateEvent } from '../api/events'
import type { EventItem, EventWrite } from '../api/types'
import { EventForm } from '../components/events/EventForm'
import { FormError } from '../components/ui/FormError'
import { useAuthStore } from '../store/auth'
import { apiErrorCode, apiErrorMessage } from '../utils/apiErrors'
import { canChangeEvent } from '../utils/permissions'
import { emptyEventForm, eventToForm } from '../validation/eventForm'

const editRoute = getRouteApi('/organizer/events/$id/edit')

const backLink = 'text-accent underline underline-offset-4'

/** A new event starts as a draft; it is published from My events. */
export function NewEventPage() {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const defaults = useMemo(() => emptyEventForm(), [])
  const create = useMutation({
    mutationFn: createEvent,
    onSuccess: async () => {
      // A draft shows only in the organizer's own lists; public lists are unchanged.
      await queryClient.invalidateQueries({ queryKey: eventsKeys.lists })
      await navigate({ to: '/organizer/events' })
    },
  })

  return (
    <section className="grid gap-8">
      <div className="grid gap-2">
        <h1 className="display text-title">New event</h1>
        <p className="text-muted">It is saved as a draft. Publish it from My events when it is ready.</p>
      </div>
      <EventForm
        defaultValues={defaults}
        creating
        submitLabel="Save draft"
        onSubmit={(body: EventWrite) => create.mutateAsync(body)}
      />
    </section>
  )
}

export function EditEventPage() {
  const { id } = editRoute.useParams()
  const query = useQuery({ queryKey: eventsKeys.detail(id), queryFn: () => getEvent(id) })

  if (query.isPending) {
    return <p className="eyebrow">Loading event</p>
  }
  if (query.isError) {
    if (apiErrorCode(query.error) === 'EVENT_NOT_FOUND') {
      return (
        <Refusal title="Event not found" text="It may have been removed, or the link is wrong." />
      )
    }
    return <FormError message={apiErrorMessage(query.error)} />
  }
  return <EditEvent event={query.data} />
}

function EditEvent({ event }: { event: EventItem }) {
  const user = useAuthStore((state) => state.user)
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const defaults = useMemo(() => eventToForm(event), [event])
  const update = useMutation({
    mutationFn: (body: EventWrite) => updateEvent(event.id, body),
    onSuccess: async (saved) => {
      // The title may change the slug, and a published event shows in public lists,
      // cities and tags, so every events query is refreshed.
      await queryClient.invalidateQueries({ queryKey: eventsKeys.all })
      await navigate({ to: '/events/$slug', params: { slug: saved.slug } })
    },
  })

  if (!canChangeEvent(user, event)) {
    return (
      <Refusal
        title="You cannot edit this event"
        text={
          event.is_past
            ? 'It has ended, so only an admin can still change it.'
            : 'Only its organizer and admins can change it.'
        }
      />
    )
  }
  if (event.status === 'cancelled') {
    return <Refusal title="This event was cancelled" text="A cancelled event can no longer be edited." />
  }

  return (
    <section className="grid gap-8">
      <div className="grid gap-2">
        <p className="eyebrow">Edit event</p>
        <h1 className="display text-title [overflow-wrap:anywhere]">{event.title}</h1>
      </div>
      <EventForm
        defaultValues={defaults}
        creating={false}
        seatsTaken={event.seats_taken}
        submitLabel="Save changes"
        onSubmit={(body) => update.mutateAsync(body)}
      />
    </section>
  )
}

function Refusal({ title, text }: { title: string; text: string }) {
  return (
    <section className="grid justify-items-start gap-3">
      <h1 className="display text-title">{title}</h1>
      <p className="text-muted">{text}</p>
      <Link to="/organizer/events" className={backLink}>
        Back to my events
      </Link>
    </section>
  )
}
