import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { getRouteApi, Link } from '@tanstack/react-router'

import { favoritesKeys, listFavorites } from '../api/favorites'
import { EventGrid } from '../components/events/EventGrid'
import { FormError } from '../components/ui/FormError'
import { Pager } from '../components/ui/Pager'
import { apiErrorMessage } from '../utils/apiErrors'

const route = getRouteApi('/me/favorites')

// Fills complete rows of four.
const PAGE_SIZE = 24

const tabClass = 'text-small text-ink no-underline hover:underline hover:underline-offset-4'
const currentTab = 'underline underline-offset-[0.35em]'

/** Events the caller saved, upcoming or past. A removed one leaves once the server confirms. */
export function MyFavoritesPage() {
  const { when = 'upcoming', page = 1 } = route.useSearch()
  const params = { when, page, page_size: PAGE_SIZE }
  const query = useQuery({
    queryKey: favoritesKeys.list(params),
    queryFn: () => listFavorites(params),
    placeholderData: keepPreviousData,
  })
  const totalPages = query.data ? Math.max(1, Math.ceil(query.data.total / PAGE_SIZE)) : 1

  return (
    <section className="grid gap-6">
      <h1 className="display text-title">My favorites</h1>

      <nav aria-label="Upcoming or past" className="flex gap-6 border-b border-rule pb-3">
        <Link
          from="/me/favorites"
          search={{}}
          className={`${tabClass} ${when === 'upcoming' ? currentTab : ''}`}
          aria-current={when === 'upcoming' ? 'page' : undefined}
        >
          Upcoming
        </Link>
        <Link
          from="/me/favorites"
          search={{ when: 'past' }}
          className={`${tabClass} ${when === 'past' ? currentTab : ''}`}
          aria-current={when === 'past' ? 'page' : undefined}
        >
          Past
        </Link>
      </nav>

      {query.isPending && <p className="eyebrow">Loading your favorites</p>}
      {query.isError && <FormError message={apiErrorMessage(query.error)} />}

      {query.data &&
        (query.data.items.length > 0 ? (
          <EventGrid events={query.data.items} columns={4} />
        ) : (
          <div className="grid justify-items-start gap-3">
            <p className="text-muted">
              {when === 'upcoming'
                ? 'You have no upcoming favorites.'
                : 'You have no past favorites.'}
            </p>
            {when === 'upcoming' && (
              <Link to="/" className="text-accent underline underline-offset-4">
                Find an event
              </Link>
            )}
          </div>
        ))}
      {/* Also under an empty page: removing the last event on page 2 must leave a way back. */}
      {query.data && <Pager page={page} totalPages={Math.max(page, totalPages)} />}
    </section>
  )
}
