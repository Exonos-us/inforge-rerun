import { ENGINE_CAPABILITY_SKILL_ARCHIVE_PUT, ENGINE_CAPABILITY_SKILL_IMPORT_CREATE } from '@rerun/contracts'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { probeSkillArchivePut, supportsSkillImportCreate } from './client'

let box = 0
const nextConn = () => ({ baseUrl: `https://engine-${++box}.test`, apiKey: 'k' })

function health(capabilities: string[]) {
    return Response.json({ status: 'ok', activeAgents: 0, capabilities })
}

function stubFetch(impl: () => Promise<Response>) {
    const fetchMock = vi.fn(impl)
    vi.stubGlobal('fetch', fetchMock)
    return fetchMock
}

afterEach(() => vi.unstubAllGlobals())

describe('probeSkillArchivePut', () => {
    it('reports a box that does not answer as unreachable, not as outdated', async () => {
        stubFetch(async () => {
            throw new TypeError('fetch failed')
        })
        expect(await probeSkillArchivePut(nextConn())).toBe('unreachable')
    })

    it('tells a box with the route from one without it', async () => {
        stubFetch(async () => health([ENGINE_CAPABILITY_SKILL_ARCHIVE_PUT]))
        expect(await probeSkillArchivePut(nextConn())).toBe('supported')
        stubFetch(async () => health(['files.stream']))
        expect(await probeSkillArchivePut(nextConn())).toBe('missing')
    })

    it('reports an error status from the box as a failure, not as outdated, and does not cache it', async () => {
        const conn = nextConn()
        stubFetch(async () => Response.json({ error: 'unauthorized' }, { status: 401 }))
        expect(await probeSkillArchivePut(conn)).toBe('failed')
        stubFetch(async () => new Response('boom', { status: 500 }))
        expect(await probeSkillArchivePut(conn)).toBe('failed')

        stubFetch(async () => health([ENGINE_CAPABILITY_SKILL_ARCHIVE_PUT]))
        expect(await probeSkillArchivePut(conn)).toBe('supported')
    })

    it('reuses a cached answer from a box that did answer', async () => {
        const conn = nextConn()
        const fetchMock = stubFetch(async () => health([ENGINE_CAPABILITY_SKILL_ARCHIVE_PUT]))
        await probeSkillArchivePut(conn)
        expect(await probeSkillArchivePut(conn)).toBe('supported')
        expect(fetchMock).toHaveBeenCalledTimes(1)
    })

    it('leaves nothing in the shared capability cache when the box does not answer', async () => {
        const conn = nextConn()
        stubFetch(async () => {
            throw new TypeError('fetch failed')
        })
        await probeSkillArchivePut(conn)

        stubFetch(async () => health([ENGINE_CAPABILITY_SKILL_IMPORT_CREATE, ENGINE_CAPABILITY_SKILL_ARCHIVE_PUT]))
        expect(await supportsSkillImportCreate(conn)).toBe(true)
        expect(await probeSkillArchivePut(conn)).toBe('supported')
    })
})
