import { describe, it, expect, vi, afterEach } from 'vitest'
import { isSecureEndpoint, generate, generateJSON, generateVision, isOllamaOnline, resetStatus } from './ollama'

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

function stubFetchResponse(response: string) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({
      ok: true,
      json: async () => ({ response, done: true }),
    })),
  )
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  resetStatus()
})

describe('generate', () => {
  it('returns the response field from the Ollama payload', async () => {
    stubFetchResponse('hello')
    await expect(generate('prompt')).resolves.toBe('hello')
  })

  it('throws with status and body on a non-ok response', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: false, status: 500, text: async () => 'boom' })),
    )
    await expect(generate('prompt')).rejects.toThrow('Ollama 500: boom')
  })

  it('rejects when the server is unreachable', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch') }))
    await expect(generate('prompt')).rejects.toThrow('Failed to fetch')
  })
})

describe('generateJSON', () => {
  it('parses a clean JSON response', async () => {
    stubFetchResponse('{"a": 1}')
    await expect(generateJSON('prompt', isObject)).resolves.toEqual({ a: 1 })
  })

  it('recovers JSON wrapped in prose via brace extraction', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    stubFetchResponse('Sure! Here is the JSON:\n```json\n{"vocab": []}\n```\nHope that helps.')
    await expect(generateJSON('prompt', isObject)).resolves.toEqual({ vocab: [] })
  })

  it('recovers JSON when surrounding prose contains stray braces', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    stubFetchResponse('Use {placeholder} syntax. Result: {"vocab": ["дом"]} — note the {braces} above.')
    await expect(generateJSON('prompt', isObject)).resolves.toEqual({ vocab: ['дом'] })
  })

  it('throws when the response contains no JSON object at all', async () => {
    stubFetchResponse('I cannot help with that.')
    await expect(generateJSON('prompt', isObject)).rejects.toThrow('Failed to parse Ollama JSON')
  })

  it('throws when the parsed JSON fails the type guard', async () => {
    stubFetchResponse('[1, 2, 3]')
    await expect(generateJSON('prompt', isObject)).rejects.toThrow('Unexpected shape in Ollama JSON')
  })
})

describe('generateVision', () => {
  it('throws with status and body on a non-ok response', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: false, status: 404, text: async () => 'model not found' })),
    )
    await expect(generateVision('prompt', 'base64img', isObject)).rejects.toThrow('Ollama vision 404: model not found')
  })

  it('recovers JSON wrapped in prose via brace extraction', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    stubFetchResponse('The image shows: {"objects": []} done')
    await expect(generateVision('prompt', 'base64img', isObject)).resolves.toEqual({ objects: [] })
  })

  it('throws when the response contains no JSON object at all', async () => {
    stubFetchResponse('just prose')
    await expect(generateVision('prompt', 'base64img', isObject)).rejects.toThrow('Failed to parse vision JSON')
  })

  it('throws when the parsed JSON fails the type guard', async () => {
    stubFetchResponse('"just a string"')
    await expect(generateVision('prompt', 'base64img', isObject)).rejects.toThrow('Unexpected shape in vision JSON')
  })
})

describe('isOllamaOnline', () => {
  it('reports offline when the server is unreachable', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('ECONNREFUSED') }))
    await expect(isOllamaOnline()).resolves.toBe(false)
  })

  it('reports offline when /api/tags responds with an error status', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 503 })))
    await expect(isOllamaOnline()).resolves.toBe(false)
  })

  it('reports online when /api/tags responds ok', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true })))
    await expect(isOllamaOnline()).resolves.toBe(true)
  })
})

describe('isSecureEndpoint', () => {
  it.each([
    ['http://localhost:11434', true],
    ['http://127.0.0.1:11434', true],
    ['https://192.168.1.5:11434', false],
    ['https://ollama.local', true],
    ['https://ollama.example.com', false],
    ['http://192.168.1.5:11434', false],
    ['http://ollama.example.com', false],
    ['not a url', false],
  ])('%s -> %s', (url, expected) => {
    expect(isSecureEndpoint(url)).toBe(expected)
  })
})

describe('request timeout', () => {
  afterEach(() => vi.unstubAllGlobals())

  const rejectWith = (name: string) =>
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new DOMException('raw browser text', name)))

  it('reports a generate timeout in plain words', async () => {
    rejectWith('TimeoutError')
    await expect(generate('hi')).rejects.toThrow('Ollama timed out')
  })

  it('reports a vision timeout in plain words', async () => {
    rejectWith('TimeoutError')
    await expect(generateVision('hi', 'img', isObject)).rejects.toThrow('Ollama timed out')
  })

  it('leaves a caller cancellation as an AbortError', async () => {
    rejectWith('AbortError')
    await expect(generate('hi')).rejects.toMatchObject({ name: 'AbortError' })
  })
})
