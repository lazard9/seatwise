import { z } from 'zod'

/** Search params of `/me/favorites`. */
export const favoritesSearchSchema = z.object({
  when: z.enum(['upcoming', 'past']).optional().catch(undefined),
  page: z.number().int().min(1).optional().catch(undefined),
})
