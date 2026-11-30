import { api } from './client'

/** Uploads one image. The server checks, resizes and re-encodes it, then returns its URL. */
export async function uploadImage(file: File): Promise<string> {
  const form = new FormData()
  form.append('file', file)
  const { data } = await api.post<{ url: string }>('/images', form)
  return data.url
}
