import { createFileRoute } from '@tanstack/react-router'

import { MyEventsPage } from '../../../pages/MyEventsPage'
import { myEventsSearchSchema } from '../../../validation/events'

export const Route = createFileRoute('/organizer/events/')({
  validateSearch: myEventsSearchSchema,
  component: MyEventsPage,
})
