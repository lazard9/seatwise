import { describe, expect, it } from 'vitest'

import { reviewFormSchema } from './reviews'

describe('review form', () => {
  it('turns the chosen radio into a number and trims the text', () => {
    expect(reviewFormSchema.parse({ rating: '4', text: '  Good. ' })).toEqual({
      rating: 4,
      text: 'Good.',
    })
  })

  it.each([null, '', '0', '6'])('refuses the rating %s', (rating) => {
    expect(reviewFormSchema.safeParse({ rating, text: '' }).success).toBe(false)
  })

  it('refuses a text over the limit', () => {
    expect(reviewFormSchema.safeParse({ rating: '4', text: 'x'.repeat(2001) }).success).toBe(false)
  })
})
