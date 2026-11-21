import { relativeDate } from '@/lib/data/friendly-columns'

// relativeDate reads as the start of a sentence ("Just now", "Yesterday", "Nov 3"); inside one, the
// relative words go lowercase and a month name keeps its capital.
export function relativeInSentence(value: string): string {
    const when = relativeDate(value)
    return /^[A-Z][a-z]{2} \d/.test(when) ? when : when.toLowerCase()
}
