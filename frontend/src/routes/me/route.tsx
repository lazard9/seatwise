import { createFileRoute } from '@tanstack/react-router'

import { requireSignedIn } from '../../auth/guards'

// Pages under /me are about the signed-in user.
export const Route = createFileRoute('/me')({
  beforeLoad: ({ location }) => requireSignedIn(location.href),
})
