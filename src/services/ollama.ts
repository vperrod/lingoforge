// Local-first by default, but overridable at build time (npm run build) for LAN
// devices / self-hosted servers that can't reach localhost — see vite.config.ts,
// which templates the same URL into index.html's CSP connect-src. Ollama is
// unauthenticated and receives prompts and camera frames: only set this to a
// server you control on a trusted network, never a public or third-party host.
import { isLocalHost } from './ollama-url'

const BASE_URL = import.meta.env.VITE_OLLAMA_URL || 'http://localhost:11434'

// Prompts and camera frames go over this connection, so plain http is only
// acceptable to the same machine; any other host must use https. Public hosts
// are refused outright (same allow-list as the build-time CSP guard), so a
// tampered VITE_OLLAMA_URL can't exfiltrate prompts or camera frames.
export function isSecureEndpoint(url: string): boolean {
  try {
    const { protocol, hostname } = new URL(url)
    if (!isLocalHost(hostname)) return false
    if (protocol === 'https:') return true
    return protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(hostname)
  } catch {
    return false
  }
}

const IS_ENDPOINT_SECURE = isSecureEndpoint(BASE_URL)
if (!IS_ENDPOINT_SECURE) {
  console.warn(`VITE_OLLAMA_URL (${BASE_URL}) is not a local/LAN host over https (or localhost); AI requests are blocked.`)
} else if (!/^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/.test(BASE_URL)) {
  console.warn(`Ollama is configured at a remote host (${BASE_URL}); prompts and camera frames leave this device.`)
}

function assertSecureEndpoint() {
  if (!IS_ENDPOINT_SECURE) throw new Error('Ollama endpoint must use https unless it is localhost')
}

interface GenerateRequest {
  model: string
  prompt: string
  system?: string
  images?: string[]
  stream: false
  format?: 'json'
  options?: { temperature?: number; num_predict?: number }
}

interface GenerateResponse {
  response: string
  done: boolean
}

let _status: 'unknown' | 'online' | 'offline' = 'unknown'
let _lastCheck = 0

export async function isOllamaOnline(): Promise<boolean> {
  if (!IS_ENDPOINT_SECURE) return false
  if (Date.now() - _lastCheck < 10_000 && _status !== 'unknown') return _status === 'online'
  try {
    const r = await fetch(`${BASE_URL}/api/tags`, { signal: AbortSignal.timeout(3000) })
    _status = r.ok ? 'online' : 'offline'
  } catch {
    _status = 'offline'
  }
  _lastCheck = Date.now()
  return _status === 'online'
}

export function resetStatus() {
  _status = 'unknown'
  _lastCheck = 0
}

// Callers (screens) pass an unmount signal so navigating away actually cancels
// the request instead of leaving Ollama churning for up to 90s.
function withTimeout(ms: number, signal?: AbortSignal): AbortSignal {
  const timeout = AbortSignal.timeout(ms)
  return signal ? AbortSignal.any([signal, timeout]) : timeout
}

// With stream: false Ollama sends no headers until it has finished, so a timeout
// always rejects the fetch itself. Screens print e.message, so make it readable.
function explainTimeout(e: unknown): never {
  if ((e as Error)?.name === 'TimeoutError') throw new Error('Ollama timed out. Check the server and try again.')
  throw e
}

export async function generate(prompt: string, system?: string, signal?: AbortSignal): Promise<string> {
  assertSecureEndpoint()
  const body: GenerateRequest = {
    model: 'gemma2:9b',
    prompt,
    system,
    stream: false,
    format: 'json',
    options: { temperature: 0.7 },
  }
  const r = await fetch(`${BASE_URL}/api/generate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: withTimeout(60_000, signal),
  }).catch(explainTimeout)
  if (!r.ok) throw new Error(`Ollama ${r.status}: ${await r.text()}`)
  const data: GenerateResponse = await r.json()
  return data.response
}

// Greedy /\{[\s\S]*\}/ grabs the wrong span when prose around the JSON has
// stray braces; instead try each '{' and return the first balanced, parseable span.
function extractJSON(raw: string): string | null {
  for (let start = raw.indexOf('{'); start !== -1; start = raw.indexOf('{', start + 1)) {
    let depth = 0
    let inString = false
    for (let i = start; i < raw.length; i++) {
      const c = raw[i]
      if (inString) {
        if (c === '\\') i++
        else if (c === '"') inString = false
      } else if (c === '"') inString = true
      else if (c === '{') depth++
      else if (c === '}' && --depth === 0) {
        const candidate = raw.slice(start, i + 1)
        try {
          JSON.parse(candidate)
          return candidate
        } catch {
          break
        }
      }
    }
  }
  return null
}

// The guard runs on the parsed value, outside the parse try/catch, so a shape
// failure is reported as one instead of falling through to brace-extraction.
function expectShape<T>(value: unknown, isValid: (value: unknown) => value is T, what: string, raw: string): T {
  if (!isValid(value)) throw new Error(`Unexpected shape in ${what}: ${raw.slice(0, 200)}`)
  return value
}

export async function generateJSON<T>(
  prompt: string,
  isValid: (value: unknown) => value is T,
  system?: string,
  signal?: AbortSignal,
): Promise<T> {
  const raw = await generate(prompt, system, signal)
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    const extracted = extractJSON(raw)
    if (!extracted) throw new Error(`Failed to parse Ollama JSON: ${raw.slice(0, 200)}`)
    console.warn(`Ollama returned malformed JSON, recovered via brace-extraction fallback: ${raw.slice(0, 200)}`)
    parsed = JSON.parse(extracted)
  }
  return expectShape(parsed, isValid, 'Ollama JSON', raw)
}

export async function generateVision<T>(
  prompt: string,
  imageBase64: string,
  isValid: (value: unknown) => value is T,
  system?: string,
  signal?: AbortSignal,
): Promise<T> {
  assertSecureEndpoint()
  const body: GenerateRequest = {
    model: 'llava:13b',
    prompt,
    system,
    images: [imageBase64],
    stream: false,
    format: 'json',
    options: { temperature: 0.5 },
  }
  const r = await fetch(`${BASE_URL}/api/generate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: withTimeout(90_000, signal),
  }).catch(explainTimeout)
  if (!r.ok) throw new Error(`Ollama vision ${r.status}: ${await r.text()}`)
  const data: GenerateResponse = await r.json()
  const raw = data.response
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    const extracted = extractJSON(raw)
    if (!extracted) throw new Error(`Failed to parse vision JSON: ${raw.slice(0, 200)}`)
    console.warn(`Ollama vision returned malformed JSON, recovered via brace-extraction fallback: ${raw.slice(0, 200)}`)
    parsed = JSON.parse(extracted)
  }
  return expectShape(parsed, isValid, 'vision JSON', raw)
}
