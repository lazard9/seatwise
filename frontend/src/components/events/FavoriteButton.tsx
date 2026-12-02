import type { EventItem } from '../../api/types'
import { useToggleFavorite } from '../../hooks/useToggleFavorite'
import { useAuthStore } from '../../store/auth'
import { apiErrorMessage } from '../../utils/apiErrors'
import { permissions } from '../../utils/permissions'
import { FormError } from '../ui/FormError'

interface FavoriteButtonProps {
  event: EventItem
  /** `icon` sits on a card's image, `text` in running layout. */
  variant: 'icon' | 'text'
}

/** The heart. Hidden for guests, and for events that cannot be saved unless already saved. */
export function FavoriteButton({ event, variant }: FavoriteButtonProps) {
  const user = useAuthStore((state) => state.user)
  const toggle = useToggleFavorite(event.id)
  const saved = event.is_favorite

  if (!permissions.favorite(user) || (event.status !== 'published' && !saved)) {
    return null
  }
  const icon = variant === 'icon'
  return (
    <div className={icon ? 'absolute top-0 right-0 grid justify-items-end' : 'grid gap-2'}>
      <button
        type="button"
        aria-label={`Favorite ${event.title}`}
        aria-pressed={saved}
        onClick={() => toggle.mutate(!saved)}
        className={
          icon
            ? 'grid size-11 cursor-pointer place-items-center bg-paper text-ink hover:text-accent'
            : 'flex min-h-11 cursor-pointer items-center gap-2 justify-self-start text-small text-ink hover:text-accent'
        }
      >
        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
          className={`size-5 stroke-current stroke-[1.75] ${saved ? 'fill-accent text-accent' : 'fill-none'}`}
        >
          <path
            strokeLinejoin="round"
            d="M12 20.5 4.2 12.6a4.9 4.9 0 0 1 0-6.9 4.8 4.8 0 0 1 6.8 0l1 1 1-1a4.8 4.8 0 0 1 6.8 0 4.9 4.9 0 0 1 0 6.9Z"
          />
        </svg>
        {!icon && <span>Favorite</span>}
      </button>
      {toggle.isError && (
        <div className={icon ? 'bg-paper p-2' : ''}>
          <FormError message={apiErrorMessage(toggle.error)} />
        </div>
      )}
    </div>
  )
}
