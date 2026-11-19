import { logger, queue, schedules } from '@trigger.dev/sdk/v3'
import { syncPendingLibrarySkills } from '@/app/api/_services/library-skill-sync.service'

const librarySkillSyncQueue = queue({ name: 'library-skill-sync', concurrencyLimit: 1 })

// Nothing in the app fires when an engine comes back online, so this is how an offline coworker
// catches up, how an unlink finishes on an engine that was down, and how a delete completes.
export async function runLibrarySkillSync(): Promise<{ skills: number; synced: number; removed: number; pending: number }> {
    const { warnings, ...counts } = await syncPendingLibrarySkills()
    logger.log('library skills synced', { ...counts, warnings: warnings.length })
    return counts
}

export const librarySkillSyncEvery15Minutes = schedules.task({
    id: 'library-skill-sync',
    cron: { pattern: '*/15 * * * *', timezone: 'Europe/Paris' },
    queue: librarySkillSyncQueue,
    maxDuration: 600,
    // The next run is the retry.
    retry: { maxAttempts: 1 },
    run: async () => runLibrarySkillSync(),
})
