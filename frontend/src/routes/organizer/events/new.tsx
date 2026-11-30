import { createFileRoute } from '@tanstack/react-router'

import { NewEventPage } from '../../../pages/EventFormPages'

export const Route = createFileRoute('/organizer/events/new')({
  component: NewEventPage,
})
