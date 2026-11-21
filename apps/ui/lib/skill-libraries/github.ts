import { LibraryError } from './errors'
import { LIBRARY_MANIFEST_FILE, MAX_LIBRARY_MANIFEST_BYTES } from './format'

export type GithubRepository = { owner: string; name: string; private: boolean; defaultBranch: string; pushedAt: string | null }
export type GithubCommit = { sha: string; message: string }

const API = 'https://api.github.com'
const MAX_REPOSITORY_PAGES = 3
export const MAX_LIBRARY_TARBALL_BYTES = 100 * 1024 * 1024

const segment = (value: string) => encodeURIComponent(value)
// Slashes stay literal for a branch like feature/x, so a '..' segment would climb out of the
// repository's route and reach another api.github.com endpoint with the token.
function refPath(ref: string): string {
    const segments = ref.split('/')
    if (segments.some(part => part === '' || part === '.' || part === '..')) throw new LibraryError('not_found', 'Not found, or this account cannot see it.')
    return segments.map(encodeURIComponent).join('/')
}

export function githubErrorOf(response: Pick<Response, 'status' | 'headers'>): LibraryError {
    const { status, headers } = response
    if (status === 401) return new LibraryError('unauthorized', 'GitHub refused the account. Reconnect it.')
    if ((status === 403 || status === 429) && (headers.get('x-ratelimit-remaining') === '0' || headers.has('retry-after'))) return new LibraryError('rate_limited', 'GitHub asked to slow down. The next sync retries.')
    if (status === 403) return new LibraryError('no_access', 'This account cannot read the repository.')
    if (status === 404) return new LibraryError('not_found', 'Not found, or this account cannot see it.')
    return new LibraryError('unavailable', `GitHub answered ${status}.`)
}

async function readCapped(response: Response, max: number, tooLarge = 'The repository is too large to read as a library.'): Promise<Uint8Array> {
    const declared = Number(response.headers.get('content-length') ?? 0)
    if (declared > max) throw new LibraryError('too_large', tooLarge)
    const reader = response.body?.getReader()
    if (!reader) return new Uint8Array()
    const chunks: Uint8Array[] = []
    let total = 0
    for (;;) {
        const { done, value } = await reader.read().catch(() => {
            throw new LibraryError('unavailable', 'GitHub could not be reached.')
        })
        if (done) break
        total += value.byteLength
        if (total > max) {
            await reader.cancel().catch(() => {})
            throw new LibraryError('too_large', tooLarge)
        }
        chunks.push(value)
    }
    const out = new Uint8Array(total)
    let offset = 0
    for (const chunk of chunks) {
        out.set(chunk, offset)
        offset += chunk.byteLength
    }
    return out
}

export function githubLibraryClient(token: string, fetchImpl: typeof fetch = fetch, options: { maxTarballBytes?: number } = {}) {
    async function call(path: string, accept = 'application/vnd.github+json'): Promise<Response> {
        let response: Response
        try {
            response = await fetchImpl(`${API}${path}`, {
                headers: { authorization: `Bearer ${token}`, accept, 'x-github-api-version': '2022-11-28', 'user-agent': 'rerun-skill-library' },
                redirect: 'follow',
            })
        } catch {
            throw new LibraryError('unavailable', 'GitHub could not be reached.')
        }
        if (!response.ok) throw githubErrorOf(response)
        return response
    }

    return {
        async getLogin(): Promise<string> {
            const body = (await (await call('/user')).json()) as { login?: string }
            return body.login ?? ''
        },

        async listRepositories(): Promise<GithubRepository[]> {
            const repos: GithubRepository[] = []
            for (let page = 1; page <= MAX_REPOSITORY_PAGES; page += 1) {
                const rows = (await (await call(`/user/repos?per_page=100&page=${page}&sort=pushed&affiliation=owner,collaborator,organization_member`)).json()) as {
                    name: string
                    owner: { login: string }
                    private: boolean
                    default_branch: string
                    pushed_at: string | null
                }[]
                repos.push(...rows.map(row => ({ owner: row.owner.login, name: row.name, private: row.private, defaultBranch: row.default_branch, pushedAt: row.pushed_at })))
                if (rows.length < 100) break
            }
            return repos
        },

        async getRepository(owner: string, repo: string): Promise<GithubRepository> {
            const row = (await (await call(`/repos/${segment(owner)}/${segment(repo)}`)).json()) as { name: string; owner: { login: string }; private: boolean; default_branch: string; pushed_at: string | null }
            return { owner: row.owner.login, name: row.name, private: row.private, defaultBranch: row.default_branch, pushedAt: row.pushed_at }
        },

        async listBranches(owner: string, repo: string): Promise<string[]> {
            const branches: string[] = []
            for (let page = 1; page <= MAX_REPOSITORY_PAGES; page += 1) {
                const rows = (await (await call(`/repos/${segment(owner)}/${segment(repo)}/branches?per_page=100&page=${page}`)).json()) as { name: string }[]
                branches.push(...rows.map(row => row.name))
                if (rows.length < 100) break
            }
            return branches
        },

        async readFile(owner: string, repo: string, path: string, ref: string): Promise<string | null> {
            try {
                const response = await call(`/repos/${segment(owner)}/${segment(repo)}/contents/${refPath(path)}?ref=${encodeURIComponent(ref)}`, 'application/vnd.github.raw')
                return new TextDecoder().decode(await readCapped(response, MAX_LIBRARY_MANIFEST_BYTES, `${LIBRARY_MANIFEST_FILE} is larger than ${MAX_LIBRARY_MANIFEST_BYTES / 1024} KB.`))
            } catch (err) {
                if (err instanceof LibraryError && err.code === 'not_found') return null
                throw err
            }
        },

        async resolveCommit(owner: string, repo: string, ref: string): Promise<GithubCommit> {
            const body = (await (await call(`/repos/${segment(owner)}/${segment(repo)}/commits/${refPath(ref)}`)).json()) as { sha: string; commit: { message: string } }
            return { sha: body.sha, message: body.commit.message.split('\n')[0].slice(0, 200) }
        },

        async downloadTarball(owner: string, repo: string, sha: string): Promise<Uint8Array> {
            return readCapped(await call(`/repos/${segment(owner)}/${segment(repo)}/tarball/${segment(sha)}`), options.maxTarballBytes ?? MAX_LIBRARY_TARBALL_BYTES)
        },
    }
}

export type GithubLibraryClient = ReturnType<typeof githubLibraryClient>
