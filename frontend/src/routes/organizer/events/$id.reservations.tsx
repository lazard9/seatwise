import { createFileRoute } from '@tanstack/react-router'

import { EventReservationsPage } from '../../../pages/EventReservationsPage'
import { eventReservationsSearchSchema } from '../../../validation/reservations'

export const Route = createFileRoute('/organizer/events/$id/reservations')({
  validateSearch: eventReservationsSearchSchema,
  component: EventReservationsPage,
})
