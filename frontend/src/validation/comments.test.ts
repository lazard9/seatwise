import { describe, expect, it } from 'vitest'

import { commentFormSchema } from './comments'

describe('comment form', () => {
  it('trims the text', () => {
    expect(commentFormSchema.parse({ body: '  Hi  ' })).toEqual({ body: 'Hi' })
  })

  it.each(['', '   ', 'x'.repeat(1001)])('refuses empty and too long texts', (body) => {
    expect(commentFormSchema.safeParse({ body }).success).toBe(false)
  })
})
