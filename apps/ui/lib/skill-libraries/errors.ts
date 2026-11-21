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
    | 'sync_failed'

export class LibraryError extends Error {
    constructor(
        readonly code: LibraryErrorCode,
        message: string,
    ) {
        super(message)
        this.name = 'LibraryError'
    }
}

// An error nobody typed is a fault of ours, not GitHub being down: it is not retried silently.
export function libraryErrorOf(err: unknown): LibraryError {
    if (err instanceof LibraryError) return err
    return new LibraryError('sync_failed', err instanceof Error ? err.message : 'The library could not be synced')
}
