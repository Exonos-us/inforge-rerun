export type LibraryErrorCode =
    | 'unauthorized'
    | 'no_access'
    | 'not_found'
    | 'rate_limited'
    | 'too_large'
    | 'unavailable'
    | 'connection_removed'
    | 'needs_reconnect'
    | 'unsupported_account'
    | 'branch_missing'
    | 'invalid_library'

export class LibraryError extends Error {
    constructor(
        readonly code: LibraryErrorCode,
        message: string,
    ) {
        super(message)
        this.name = 'LibraryError'
    }
}

export function libraryErrorOf(err: unknown): LibraryError {
    if (err instanceof LibraryError) return err
    return new LibraryError('unavailable', err instanceof Error ? err.message : 'The library could not be synced')
}
