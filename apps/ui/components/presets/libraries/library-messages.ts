import { useWorkspaceSettingsStore } from '@/stores/workspace-settings.store'

export type LibraryErrorAction = 'reconnect' | 'disconnect'

const MESSAGES: Record<string, string> = {
    needs_reconnect: 'The GitHub account needs to be reconnected.',
    unauthorized: 'The GitHub account needs to be reconnected.',
    connection_removed: 'The GitHub account this library used was removed. Disconnect it, then connect it again with another account.',
    no_access: 'This account can no longer read the repository.',
    not_found: 'This account can no longer read the repository.',
    branch_missing: 'The branch is gone from the repository.',
    too_large: 'The repository is too large to read as a library.',
    unsupported_account: 'This GitHub account cannot read libraries. Connect one with GitHub sign-in or a token.',
    rate_limited: 'GitHub could not be reached. The next sync tries again.',
    unavailable: 'GitHub could not be reached. The next sync tries again.',
}

const ACTIONS: Record<string, LibraryErrorAction> = {
    needs_reconnect: 'reconnect',
    unauthorized: 'reconnect',
    no_access: 'reconnect',
    not_found: 'reconnect',
    connection_removed: 'disconnect',
    branch_missing: 'disconnect',
}

// invalid_library keeps the stored message on purpose: it names the file and the problem.
export function libraryErrorMessage(code: string | null, fallback: string): string {
    return (code && MESSAGES[code]) || fallback
}

export function libraryErrorAction(code: string | null): LibraryErrorAction | null {
    return (code && ACTIONS[code]) || null
}

const SKIP_REASONS: Record<string, string> = {
    name_taken: 'A skill with this name is already in the store',
    adoption_unavailable: 'The store skill it was to replace is gone',
}

export function skippedReason(reason: string): string {
    return SKIP_REASONS[reason] ?? reason
}

// The settings store shows one panel at a time: opening Global apps closes the store.
export function openGlobalApps() {
    useWorkspaceSettingsStore.getState().openWorkspacePanel('global_apps')
}
