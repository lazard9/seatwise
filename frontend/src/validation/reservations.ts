import { z } from 'zod'

import { RESERVATION_STATUSES } from '../api/types'

// The same limits as the backend's ReservationCreate.
export const SEATS_MIN = 1
export const SEATS_MAX = 6

export const reserveFormSchema = z.object({
  seats: z
    .number({ error: 'Choose how many seats.' })
    .int()
    .min(SEATS_MIN, 'Choose at least 1 seat.')
    .max(SEATS_MAX, `At most ${SEATS_MAX} seats per reservation.`),
})

export type ReserveFormValues = z.infer<typeof reserveFormSchema>

/** Search params of `/me/reservations`. */
export const myReservationsSearchSchema = z.object({
  when: z.enum(['upcoming', 'past']).optional().catch(undefined),
  page: z.number().int().min(1).optional().catch(undefined),
})

export type MyReservationsSearch = z.infer<typeof myReservationsSearchSchema>

/** Search params of `/organizer/events/$id/reservations`. */
export const eventReservationsSearchSchema = z.object({
  status: z.enum(RESERVATION_STATUSES).optional().catch(undefined),
  page: z.number().int().min(1).optional().catch(undefined),
})

export type EventReservationsSearch = z.infer<typeof eventReservationsSearchSchema>
