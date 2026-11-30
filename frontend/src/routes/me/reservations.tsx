import { createFileRoute } from '@tanstack/react-router'

import { MyReservationsPage } from '../../pages/MyReservationsPage'
import { myReservationsSearchSchema } from '../../validation/reservations'

export const Route = createFileRoute('/me/reservations')({
  validateSearch: myReservationsSearchSchema,
  component: MyReservationsPage,
})
