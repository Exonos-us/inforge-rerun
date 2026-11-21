'use client'

import type { LibrarySkillSourceView } from '@/app/api/_services/skill-library.service'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { ExternalLinkIcon, InfoIcon } from '@/lib/icons'

export function LibrarySourceBanner({ source, onOpenLibrary }: { source: LibrarySkillSourceView; onOpenLibrary?: (libraryId: string) => void }) {
    return (
        <Alert variant="info" beam={false}>
            <InfoIcon />
            <AlertTitle className="text-xs">From the {source.libraryName} library</AlertTitle>
            <AlertDescription className="flex min-w-0 flex-col gap-2 text-xs">
                <p>Edit it in GitHub; it updates here on the next sync.</p>
                <p className="font-mono text-[11px] break-all text-muted-foreground">
                    {source.repo} › {source.path}
                    {source.sha && ` · ${source.sha.slice(0, 7)}`}
                </p>
                <div className="flex flex-wrap gap-2">
                    <Button size="sm" variant="outline" asChild>
                        <a href={source.url} target="_blank" rel="noreferrer">
                            <ExternalLinkIcon />
                            Open in GitHub
                        </a>
                    </Button>
                    {onOpenLibrary && (
                        <Button size="sm" variant="outline" onClick={() => onOpenLibrary(source.libraryId)}>
                            Library
                        </Button>
                    )}
                </div>
            </AlertDescription>
        </Alert>
    )
}
