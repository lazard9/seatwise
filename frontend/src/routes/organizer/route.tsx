import { createFileRoute } from '@tanstack/react-router'

import { requireRole } from '../../auth/guards'

// Pages under /organizer are for organizers and admins.
export const Route = createFileRoute('/organizer')({
  beforeLoad: ({ location }) => requireRole(['organizer', 'admin'], location.href),
})
