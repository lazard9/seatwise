import { createFileRoute } from '@tanstack/react-router'

import { MyFavoritesPage } from '../../pages/MyFavoritesPage'
import { favoritesSearchSchema } from '../../validation/favorites'

export const Route = createFileRoute('/me/favorites')({
  validateSearch: favoritesSearchSchema,
  component: MyFavoritesPage,
})
