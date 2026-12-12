function getApiBaseUrl() {
  const configured = import.meta.env.VITE_API_BASE_URL?.trim()

  if (!configured) {
    throw new Error('Set VITE_API_BASE_URL before starting or building Spectra.')
  }

  const url = new URL(configured)

  if (!['http:', 'https:'].includes(url.protocol)) {
    throw new Error('VITE_API_BASE_URL must be an HTTP or HTTPS URL.')
  }

  if (import.meta.env.PROD && url.protocol !== 'https:') {
    throw new Error('The production API URL must use HTTPS.')
  }

  if (url.username || url.password || url.search || url.hash) {
    throw new Error('Use a plain API base URL without credentials, query, or hash.')
  }

  return url.href.replace(/\/+$/, '')
}

const API_BASE_URL = getApiBaseUrl()

export class ApiError extends Error {
  constructor(message, status) {
    super(message)
    this.name = 'ApiError'
    this.status = status
  }
}

export async function apiRequest(path, { method = 'GET', body, signal } = {}) {
  const headers = { Accept: 'application/json' }
  const options = { method, headers, signal }

  if (body !== undefined) {
    headers['Content-Type'] = 'application/json'
    options.body = JSON.stringify(body)
  }

  let response

  try {
    response = await fetch(`${API_BASE_URL}${path}`, options)
  } catch (error) {
    // TanStack Query can cancel a request when the user changes files.
    if (signal?.aborted) throw error

    throw new ApiError('Could not reach the Spectra API. Please try again.', 0)
  }

  if (!response.ok) {
    const payload = await response.json().catch(() => null)
    const message = Array.isArray(payload?.message)
      ? payload.message.join(', ')
      : payload?.message

    throw new ApiError(
      typeof message === 'string' ? message : `Request failed (${response.status}).`,
      response.status,
    )
  }

  if (response.status === 204) return null

  const contentType = response.headers.get('content-type') || ''

  if (!contentType.includes('application/json')) {
    throw new ApiError(
      'Expected JSON from the API. Check the configured backend URL.',
      response.status,
    )
  }

  return response.json()
}