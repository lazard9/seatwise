import { Link } from '@tanstack/react-router'

interface PagerProps {
  page: number
  totalPages: number
}

const linkClass = 'font-medium text-accent underline'

/** Previous and next page of the current list. The page number lives in the URL. */
export function Pager({ page, totalPages }: PagerProps) {
  if (totalPages <= 1) {
    return null
  }
  return (
    <nav aria-label="Pages" className="flex items-center gap-4 text-small">
      {page > 1 && (
        <Link to="." search={(prev) => ({ ...prev, page: page - 1 })} className={linkClass}>
          Previous
        </Link>
      )}
      <span>
        Page {page} of {totalPages}
      </span>
      {page < totalPages && (
        <Link to="." search={(prev) => ({ ...prev, page: page + 1 })} className={linkClass}>
          Next
        </Link>
      )}
    </nav>
  )
}
