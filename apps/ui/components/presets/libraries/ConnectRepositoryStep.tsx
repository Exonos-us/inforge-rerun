'use client'

import { inspectGithubRepositoryAction, listGithubRepositoriesAction } from '@/app/api/_actions/skill-library.actions'
import type { LibraryRepoCheck } from '@/app/api/_services/skill-library.service'
import { guarded } from '@/components/presets/action-guard'
import { RepositoryList, RepositoryListSkeleton } from '@/components/presets/libraries/RepositoryList'
import { AreaChip } from '@/components/presets/store-parts'
import { Button } from '@/components/ui/button'
import { Field } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import type { GithubRepository } from '@/lib/skill-libraries/github'
import { SearchIcon } from '@/lib/icons'
import { Skeleton } from '@rerun/ui/primitives'
import { useEffect, useMemo, useRef, useState } from 'react'

export type PickedRepository = { owner: string; name: string }

type Listing = { status: 'loading' } | { status: 'error'; error: string } | { status: 'ready'; login: string; repositories: GithubRepository[] }

type ConnectRepositoryStepProps = {
    connectionId: string
    repo: PickedRepository | null
    branch: string | null
    check: LibraryRepoCheck | null
    onChange: (next: { repo: PickedRepository; branch: string | null; check: LibraryRepoCheck | null }) => void
    onInspectingChange: (inspecting: boolean) => void
}

export function ConnectRepositoryStep({ connectionId, repo, branch, check, onChange, onInspectingChange }: ConnectRepositoryStepProps) {
    const [listing, setListing] = useState<Listing>({ status: 'loading' })
    const [attempt, setAttempt] = useState(0)
    const [owner, setOwner] = useState<string | null>(repo?.owner ?? null)
    const [query, setQuery] = useState('')
    const [inspecting, setInspecting] = useState(false)
    const [problem, setProblem] = useState<string | null>(null)
    const [branches, setBranches] = useState<string[]>(check?.branches ?? [])
    const latestInspect = useRef(0)
    const onInspectingChangeRef = useRef(onInspectingChange)
    useEffect(() => {
        onInspectingChangeRef.current = onInspectingChange
    })

    useEffect(() => {
        const inspections = latestInspect
        return () => {
            inspections.current += 1
            onInspectingChangeRef.current(false)
        }
    }, [])

    useEffect(() => {
        let current = true
        void guarded(() => listGithubRepositoriesAction({ connectionId })).then(result => {
            if (!current) return
            if (!result) return setListing({ status: 'error', error: 'The server did not answer. Try again.' })
            if (!result.ok) return setListing({ status: 'error', error: result.error })
            setListing({ status: 'ready', login: result.login, repositories: result.repositories })
        })
        return () => {
            current = false
        }
    }, [connectionId, attempt])

    const repositories = useMemo(() => (listing.status === 'ready' ? listing.repositories : []), [listing])
    const owners = useMemo(() => [...new Set(repositories.map(candidate => candidate.owner))], [repositories])
    const activeOwner = owner && owners.includes(owner) ? owner : (owners[0] ?? null)
    const needle = query.trim().toLowerCase()
    const shown = repositories.filter(candidate => candidate.owner === activeOwner && (!needle || candidate.name.toLowerCase().includes(needle)))

    const inspect = async (picked: PickedRepository, chosenBranch: string | null) => {
        const ticket = ++latestInspect.current
        onChange({ repo: picked, branch: chosenBranch, check: null })
        if (!chosenBranch) setBranches([])
        setProblem(null)
        setInspecting(true)
        onInspectingChange(true)
        const result = await guarded(() => inspectGithubRepositoryAction({ connectionId, owner: picked.owner, repo: picked.name, branch: chosenBranch ?? undefined }))
        if (ticket !== latestInspect.current) return
        setInspecting(false)
        onInspectingChange(false)
        if (!result) return setProblem('The server did not answer. Pick the repository again.')
        if (!result.ok) return setProblem(result.error)
        setBranches(result.check.branches)
        onChange({ repo: picked, branch: result.check.branch, check: result.check })
    }

    if (listing.status === 'loading') return <RepositoryStepSkeleton />
    if (listing.status === 'error') {
        return (
            <div className="flex flex-col items-start gap-2 p-4">
                <p className="text-xs text-destructive">{listing.error}</p>
                <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                        setListing({ status: 'loading' })
                        setAttempt(attempt + 1)
                    }}
                >
                    Try again
                </Button>
            </div>
        )
    }

    return (
        <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-4">
            <p className="text-xs text-muted-foreground">
                Signed in as <span className="font-medium text-foreground">@{listing.login}</span>
            </p>
            {owners.length > 1 && (
                <div className="flex flex-wrap gap-1.5">
                    {owners.map(candidate => (
                        <AreaChip key={candidate} label={candidate} active={candidate === activeOwner} onClick={() => setOwner(candidate)} />
                    ))}
                </div>
            )}
            <div className="relative">
                <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
                <Input value={query} onChange={event => setQuery(event.target.value)} placeholder="Search repositories" className="h-8 pl-8 text-xs" aria-label="Search repositories" />
            </div>
            <RepositoryList repositories={shown} selected={repo} inspecting={inspecting} check={check} problem={problem} emptyHint={needle ? `No repository matches “${query.trim()}”.` : 'No repositories here. If this is an organisation, it may need to approve Rerun on GitHub.'} onPick={picked => void inspect(picked, null)} />
            {repo && branches.length > 0 && (
                <Field label="Branch" htmlFor="library-branch">
                    <Select value={branch ?? undefined} disabled={inspecting} onValueChange={next => void inspect(repo, next)}>
                        <SelectTrigger id="library-branch" className="w-full sm:w-72">
                            <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                            {branches.map(candidate => (
                                <SelectItem key={candidate} value={candidate}>
                                    {candidate}
                                </SelectItem>
                            ))}
                        </SelectContent>
                    </Select>
                </Field>
            )}
        </div>
    )
}

function RepositoryStepSkeleton() {
    return (
        <div className="flex min-h-0 flex-1 flex-col gap-3 p-4">
            <Skeleton className="h-3 w-40" />
            <Skeleton className="h-8 w-full" />
            <RepositoryListSkeleton />
        </div>
    )
}
