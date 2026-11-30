import { createFileRoute } from '@tanstack/react-router'

import { EditEventPage } from '../../../pages/EventFormPages'

export const Route = createFileRoute('/organizer/events/$id/edit')({
  component: EditEventPage,
})
