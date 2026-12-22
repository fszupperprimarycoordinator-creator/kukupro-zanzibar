import { useEffect, useRef, useState } from 'react'
import type { Lang } from '../i18n'

/** The browser's own speech recognition. TypeScript's DOM types leave it out. */
interface Recognition {
  lang: string; interimResults: boolean; continuous: boolean; maxAlternatives: number
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null
  onerror: ((e: { error: string }) => void) | null
  onend: (() => void) | null
  start(): void; stop(): void; abort(): void
}
type Maker = new () => Recognition
const maker = (): Maker | undefined => { const w = window as unknown as { SpeechRecognition?: Maker; webkitSpeechRecognition?: Maker }; return w.SpeechRecognition ?? w.webkitSpeechRecognition }
export const speechOffered = () => !!maker()
export type SpeechProblem = 'sp.e_language' | 'sp.e_blocked' | 'sp.e_silent' | 'sp.e_failed'
const PROBLEMS: Record<string, SpeechProblem> = { 'language-not-supported': 'sp.e_language', 'not-allowed': 'sp.e_blocked', 'service-not-allowed': 'sp.e_blocked', 'audio-capture': 'sp.e_blocked', 'no-speech': 'sp.e_silent' }

/** Listens once per press, and never while the screen is closed or hidden. */
export function useSpeech(lang: Lang, onText: (text: string) => void) {
  const [listening, setListening] = useState(false)
  const [heard, setHeard] = useState('')
  const [problem, setProblem] = useState<SpeechProblem | null>(null)
  const current = useRef<Recognition | null>(null)
  const drop = () => { const r = current.current; current.current = null; if (r) { r.onresult = r.onerror = r.onend = null; r.abort() } setListening(false); setHeard('') }
  useEffect(() => {
    const hide = () => { if (document.hidden) drop() }
    document.addEventListener('visibilitychange', hide)
    return () => { document.removeEventListener('visibilitychange', hide); drop() }
  }, [])
  const start = () => {
    const Make = maker()
    if (!Make || current.current) return
    const r = new Make()
    let text = '', failed = false
    r.lang = lang === 'sw' ? 'sw-TZ' : 'en-GB'
    r.interimResults = true; r.continuous = false; r.maxAlternatives = 1
    // The whole list every time: some phones repeat earlier results.
    r.onresult = (e) => { text = Array.from(e.results, (x) => x[0]!.transcript).join(' ').replace(/\s+/g, ' ').trim(); setHeard(text) }
    r.onerror = (e) => { if (e.error !== 'aborted') { failed = true; setProblem(PROBLEMS[e.error] ?? 'sp.e_failed') } }
    r.onend = () => { current.current = null; setListening(false); setHeard(''); if (text) { setProblem(null); onText(text) } else if (!failed) setProblem('sp.e_silent') }
    setProblem(null); current.current = r
    try { r.start(); setListening(true) } catch { current.current = null; setProblem('sp.e_failed') }
  }
  return { listening, heard, problem, start, stop: () => current.current?.stop() }
}
