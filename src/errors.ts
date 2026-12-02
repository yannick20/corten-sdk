/** Erreur HTTP structurée renvoyée par corten-server (`{ error, message }`). */
export class CortenError extends Error {
  readonly status: number
  readonly code: string
  /** Présent sur `429 Too Many Requests` : secondes avant le reset du quota. */
  readonly retryAfter?: number

  constructor(status: number, code: string, message: string, retryAfter?: number) {
    super(message)
    this.name = 'CortenError'
    this.status = status
    this.code = code
    this.retryAfter = retryAfter
  }
}

export async function parseErrorResponse(res: Response): Promise<CortenError> {
  let code = `http_${res.status}`
  let message = res.statusText || `Request failed with status ${res.status}`

  try {
    const body = (await res.json()) as { error?: string; message?: string }
    if (body && typeof body === 'object') {
      if (typeof body.error === 'string') code = body.error
      if (typeof body.message === 'string') message = body.message
    }
  }
  catch {
    // Corps vide ou non JSON : on garde statusText.
  }

  const retryHeader = res.headers.get('retry-after')
  const retryAfter = retryHeader ? Number.parseInt(retryHeader, 10) : undefined

  return new CortenError(
    res.status,
    code,
    message,
    Number.isFinite(retryAfter) ? retryAfter : undefined,
  )
}
