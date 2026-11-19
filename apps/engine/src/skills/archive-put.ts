import { existsSync } from 'node:fs'
import { chmod, lstat, mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { extract } from 'tar'
import { createSkillArchiveTally, normalizeSkillArchivePath } from '@rerun/contracts'
import { agentDir, skillDir } from '../config/paths.js'
import { newId } from '../lib/ids.js'
import { parseSkillMarkdown, readSkill, type Skill } from './loader.js'

export class SkillArchiveError extends Error {}

const STALE_STAGING_MS = 10 * 60 * 1000

function stagingRoot(agentId: string): string {
    return resolve(agentDir(agentId), '.skill-staging')
}

// Leftovers of an upload the process died in. Only `put-*` entries old enough that no upload in
// flight can own them: writeSkillFolder stages beside us under other names.
async function removeStaleUploads(agentId: string): Promise<void> {
    const root = stagingRoot(agentId)
    const entries = await readdir(root).catch(() => [])
    for (const name of entries) {
        if (!name.startsWith('put-')) continue
        const info = await lstat(resolve(root, name)).catch(() => null)
        if (info && Date.now() - info.mtimeMs > STALE_STAGING_MS) await rm(resolve(root, name), { recursive: true, force: true })
    }
}

// A skill's script must keep running, nothing else of the archive's modes survives: no setuid,
// no setgid, no sticky bit, no group or world write.
async function normalizeModes(dir: string): Promise<void> {
    for (const name of await readdir(dir)) {
        const path = resolve(dir, name)
        const info = await lstat(path)
        if (info.isDirectory()) {
            await chmod(path, 0o755)
            await normalizeModes(path)
        } else {
            await chmod(path, info.mode & 0o111 ? 0o755 : 0o644)
        }
    }
}

// A body that is not a gzip tar is the caller's mistake; a full disk or a permission error is the engine's.
function isArchiveParseError(err: unknown): boolean {
    if (!(err instanceof Error)) return false
    const code = (err as { code?: unknown }).code
    return typeof code === 'string' && (code.startsWith('TAR_') || code.startsWith('Z_'))
}

async function extractValidated(tarball: string, target: string): Promise<void> {
    const tally = createSkillArchiveTally()
    let refusal: string | null = null
    // node-tar calls the filter synchronously from its header parser: a throw here escapes extract()
    // and takes the process down. The refusal is recorded and raised once extract has returned.
    try {
        await extract({
            file: tarball,
            cwd: target,
            // An engine may run as root, where node-tar would otherwise keep the archive's owner.
            preserveOwner: false,
            filter: (path, entry) => {
                if (refusal) return false
                const type = 'type' in entry ? entry.type : 'File'
                const error = tally.add({ path, type, size: entry.size })
                if (error) {
                    refusal = error
                    return false
                }
                return normalizeSkillArchivePath(path) !== ''
            },
        })
    } catch (err) {
        if (!isArchiveParseError(err)) throw err
        throw new SkillArchiveError(`Not a readable skill archive: ${err instanceof Error ? err.message : String(err)}`)
    }
    const error = refusal ?? tally.finish()
    if (error) throw new SkillArchiveError(error)
}

const queues = new Map<string, Promise<unknown>>()

function serialized<T>(key: string, task: () => Promise<T>): Promise<T> {
    const run = (queues.get(key) ?? Promise.resolve()).catch(() => undefined).then(task)
    const tail = run.catch(() => undefined)
    queues.set(key, tail)
    void tail.then(() => {
        if (queues.get(key) === tail) queues.delete(key)
    })
    return run
}

export function putSkillFolderFromArchive(agentId: string, slug: string, tarball: Buffer): Promise<{ skill: Skill; created: boolean }> {
    return serialized(`${agentDir(agentId)}/${slug}`, () => writeArchive(agentId, slug, tarball))
}

async function writeArchive(agentId: string, slug: string, tarball: Buffer): Promise<{ skill: Skill; created: boolean }> {
    await removeStaleUploads(agentId)
    const root = stagingRoot(agentId)
    const token = `put-${newId()}`
    const tarFile = resolve(root, `${token}.tar.gz`)
    const unpacked = resolve(root, token)
    const previous = resolve(root, `${token}-old`)
    const target = skillDir(agentId, slug)
    let keepPrevious = false

    try {
        await mkdir(unpacked, { recursive: true })
        await writeFile(tarFile, tarball)
        await extractValidated(tarFile, unpacked)
        try {
            parseSkillMarkdown(await readFile(resolve(unpacked, 'SKILL.md'), 'utf8'))
        } catch (err) {
            throw new SkillArchiveError(err instanceof Error ? err.message : 'Invalid SKILL.md')
        }
        await normalizeModes(unpacked)

        await mkdir(resolve(target, '..'), { recursive: true })
        const created = !existsSync(target)
        if (!created) await rename(target, previous)
        try {
            await rename(unpacked, target)
        } catch (err) {
            if (!created) {
                keepPrevious = true
                await rename(previous, target)
                keepPrevious = false
            }
            throw err
        }
        return { skill: await readSkill(agentId, slug), created }
    } finally {
        await rm(tarFile, { force: true })
        await rm(unpacked, { recursive: true, force: true })
        if (!keepPrevious) await rm(previous, { recursive: true, force: true })
    }
}
