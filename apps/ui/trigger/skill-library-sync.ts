import { logger, queue, schedules, task } from '@trigger.dev/sdk/v3'
import { runLibrarySync, syncDueLibraries } from '@/app/api/_services/skill-library-sync.service'

const skillLibrarySyncQueue = queue({ name: 'skill-library-sync', concurrencyLimit: 2 })
const skillLibraryScheduleQueue = queue({ name: 'skill-library-sync-schedule', concurrencyLimit: 1 })

export async function runSkillLibrarySyncTask(payload: { libraryId: string; syncId: string }): Promise<{ outcome: string }> {
    const outcome = await runLibrarySync(payload.libraryId, payload.syncId)
    logger.log('skill library synced', { libraryId: payload.libraryId, outcome })
    return { outcome }
}

export async function runSkillLibrarySchedule(): Promise<{ libraries: number; started: number }> {
    const counts = await syncDueLibraries()
    logger.log('skill libraries checked', counts)
    return counts
}

// Started by connect and "Sync now", which already hold the claim and the sync row.
export const skillLibrarySync = task({
    id: 'skill-library-sync',
    queue: skillLibrarySyncQueue,
    maxDuration: 600,
    retry: { maxAttempts: 1 },
    run: runSkillLibrarySyncTask,
})

export const skillLibrarySyncEvery15Minutes = schedules.task({
    id: 'skill-library-sync-schedule',
    cron: { pattern: '*/15 * * * *', timezone: 'Europe/Paris' },
    queue: skillLibraryScheduleQueue,
    maxDuration: 600,
    retry: { maxAttempts: 1 },
    run: async () => runSkillLibrarySchedule(),
})
