/** An expected failure. `code` is a translation key under "err." */
export class AppError extends Error {
  constructor(readonly code: string, readonly values: Record<string, string | number> = {}) {
    super(code)
    this.name = 'AppError'
  }
}
