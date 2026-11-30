import '@testing-library/jest-dom/vitest'
import { cleanup } from '@testing-library/react'
import { afterAll, afterEach, beforeAll, vi } from 'vitest'

import { resetSessionForTests } from '../auth/session'
import { resetAuthStore } from '../store/auth'
import { server } from './server'

// jsdom does not implement scrolling; the router calls it on navigation.
window.scrollTo = vi.fn() as unknown as typeof window.scrollTo

// jsdom has no layout. The rich text editor (ProseMirror) measures the selection to
// scroll it into view; empty measurements are enough for tests.
const noRects = (): DOMRectList => {
  const list = { length: 0, item: () => null, [Symbol.iterator]: [][Symbol.iterator] }
  return list as unknown as DOMRectList
}
Range.prototype.getClientRects = noRects
Range.prototype.getBoundingClientRect = () => new DOMRect()
document.elementFromPoint = () => null

// A request with no handler fails the test, so no test talks to a real server.
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }))

afterEach(() => {
  cleanup()
  server.resetHandlers()
  resetAuthStore()
  resetSessionForTests()
})

afterAll(() => server.close())
