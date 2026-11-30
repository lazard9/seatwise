import { api } from './client'
import type { EventReservation, MyReservation, Page, Reservation, ReservationStatus } from './types'

export interface MyReservationsParams {
  when?: 'upcoming' | 'past' | undefined
  page?: number | undefined
  page_size?: number | undefined
}

export interface EventReservationsParams {
  status?: ReservationStatus | undefined
  page?: number | undefined
  page_size?: number | undefined
}

export async function reserveSeats(eventId: string, seats: number): Promise<Reservation> {
  const { data } = await api.post<Reservation>(
    `/events/${encodeURIComponent(eventId)}/reservations`,
    { seats },
  )
  return data
}

/** Cancels the caller's reservation; the seats are released. */
export async function cancelReservation(id: string): Promise<Reservation> {
  const { data } = await api.post<Reservation>(`/reservations/${encodeURIComponent(id)}/cancel`)
  return data
}

export async function listMyReservations(params: MyReservationsParams): Promise<Page<MyReservation>> {
  const { data } = await api.get<Page<MyReservation>>('/me/reservations', { params })
  return data
}

export async function listEventReservations(
  eventId: string,
  params: EventReservationsParams,
): Promise<Page<EventReservation>> {
  const { data } = await api.get<Page<EventReservation>>(
    `/events/${encodeURIComponent(eventId)}/reservations`,
    { params },
  )
  return data
}

export const reservationsKeys = {
  all: ['reservations'] as const,
  mine: (params: MyReservationsParams) => ['reservations', 'mine', params] as const,
  forEvent: (eventId: string, params: EventReservationsParams) =>
    ['reservations', 'event', eventId, params] as const,
}
