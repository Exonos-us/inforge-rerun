import { describe, expect, it, vi } from 'vitest'
import { githubLibraryClient } from './github'
import { LibraryError } from './errors'

function respond(status: number, body: unknown, headers: Record<string, string> = {}) {
    return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers })
}

describe('githubLibraryClient', () => {
    it('sends the token and reads the login', async () => {
        const fetchImpl = vi.fn(async () => respond(200, { login: 'octo' }))
        await expect(githubLibraryClient('tok', fetchImpl).getLogin()).resolves.toBe('octo')
        const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit]
        expect(url).toBe('https://api.github.com/user')
        expect((init.headers as Record<string, string>).authorization).toBe('Bearer tok')
    })

    it('lists repositories across pages until a short page', async () => {
        const page = (count: number, offset: number) => Array.from({ length: count }, (_, index) => ({ name: `r${offset + index}`, owner: { login: 'acme' }, private: true, default_branch: 'main', pushed_at: null }))
        const fetchImpl = vi.fn().mockResolvedValueOnce(respond(200, page(100, 0))).mockResolvedValueOnce(respond(200, page(3, 100)))
        const repos = await githubLibraryClient('tok', fetchImpl).listRepositories()
        expect(repos).toHaveLength(103)
        expect(repos[0]).toEqual({ owner: 'acme', name: 'r0', private: true, defaultBranch: 'main', pushedAt: null })
    })

    it('reads a repository and its default branch', async () => {
        const client = githubLibraryClient('tok', vi.fn(async () => respond(200, { name: 'lib', owner: { login: 'acme' }, private: true, default_branch: 'trunk', pushed_at: null })))
        await expect(client.getRepository('acme', 'lib')).resolves.toMatchObject({ defaultBranch: 'trunk' })
    })

    it('returns null for a missing file and its text otherwise', async () => {
        const client = githubLibraryClient('tok', vi.fn().mockResolvedValueOnce(respond(404, {})).mockResolvedValueOnce(respond(200, 'format: 1\n')))
        await expect(client.readFile('acme', 'lib', 'rerun-library.yaml', 'main')).resolves.toBeNull()
        await expect(client.readFile('acme', 'lib', 'rerun-library.yaml', 'main')).resolves.toBe('format: 1\n')
    })

    it.each(['../../../../user', 'main/../../x', 'a//b', '/main', 'main/', '.'])('refuses the ref %s without calling GitHub', async ref => {
        const fetchImpl = vi.fn(async () => respond(200, { sha: 'abc', commit: { message: 'm' } }))
        const client = githubLibraryClient('tok', fetchImpl)
        await expect(client.resolveCommit('acme', 'lib', ref)).rejects.toMatchObject({ code: 'not_found' })
        await expect(client.readFile('acme', 'lib', ref, 'main')).resolves.toBeNull()
        expect(fetchImpl).not.toHaveBeenCalled()
    })

    it('resolves a branch to its commit sha and first message line', async () => {
        const client = githubLibraryClient('tok', vi.fn(async () => respond(200, { sha: 'abc', commit: { message: 'fix: one\n\nmore' } })))
        await expect(client.resolveCommit('acme', 'lib', 'feature/x')).resolves.toEqual({ sha: 'abc', message: 'fix: one' })
    })

    it.each([
        [401, {}, 'unauthorized'],
        [403, { 'x-ratelimit-remaining': '0' }, 'rate_limited'],
        [429, { 'retry-after': '30' }, 'rate_limited'],
        [403, {}, 'no_access'],
        [404, {}, 'not_found'],
        [502, {}, 'unavailable'],
    ])('maps %s %o to %s', async (status, headers, code) => {
        const client = githubLibraryClient('tok', vi.fn(async () => respond(status, {}, headers)))
        await expect(client.getLogin()).rejects.toMatchObject({ code })
    })

    it('refuses a tarball over the size cap', async () => {
        const big = new Uint8Array(10)
        const client = githubLibraryClient('tok', vi.fn(async () => new Response(big, { status: 200 })), { maxTarballBytes: 5 })
        const failure = client.downloadTarball('acme', 'lib', 'abc')
        await expect(failure).rejects.toBeInstanceOf(LibraryError)
        await expect(failure).rejects.toMatchObject({ code: 'too_large' })
    })

    it('refuses a declared length over the cap before reading the body', async () => {
        const body = new ReadableStream<Uint8Array>({
            pull() {
                throw new Error('body must not be read')
            },
        })
        const client = githubLibraryClient('tok', vi.fn(async () => new Response(body, { status: 200, headers: { 'content-length': '10' } })), { maxTarballBytes: 5 })
        await expect(client.downloadTarball('acme', 'lib', 'abc')).rejects.toMatchObject({ code: 'too_large' })
    })

    it('reads a download dropped half-way as GitHub being unreachable', async () => {
        let sent = false
        const body = new ReadableStream<Uint8Array>({
            pull(controller) {
                if (sent) throw new TypeError('terminated')
                sent = true
                controller.enqueue(new Uint8Array(3))
            },
        })
        const client = githubLibraryClient('tok', vi.fn(async () => new Response(body, { status: 200 })))
        const failure = client.downloadTarball('acme', 'lib', 'abc')
        await expect(failure).rejects.toBeInstanceOf(LibraryError)
        await expect(failure).rejects.toMatchObject({ code: 'unavailable', message: 'GitHub could not be reached.' })
    })

    it('says the manifest is too large, not the repository', async () => {
        const client = githubLibraryClient('tok', vi.fn(async () => new Response('x'.repeat(70 * 1024), { status: 200 })))
        await expect(client.readFile('acme', 'lib', 'rerun-library.yaml', 'main')).rejects.toMatchObject({ code: 'too_large', message: 'rerun-library.yaml is larger than 64 KB.' })
    })

    it('lists branches across pages until a short page', async () => {
        const page = (count: number, offset: number) => Array.from({ length: count }, (_, index) => ({ name: `b${offset + index}` }))
        const fetchImpl = vi.fn().mockResolvedValueOnce(respond(200, page(100, 0))).mockResolvedValueOnce(respond(200, page(2, 100)))
        await expect(githubLibraryClient('tok', fetchImpl).listBranches('acme', 'lib')).resolves.toHaveLength(102)
    })
})
