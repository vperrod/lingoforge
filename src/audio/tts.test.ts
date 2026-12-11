import { readFileSync } from 'node:fs'
import { afterEach, describe, it, expect, vi } from 'vitest'
import { audioUrl, speak, stopSpeaking } from './tts'

describe('audioUrl', () => {
  it('keeps a question mark out of the path so the MP3 is reachable', () => {
    expect(audioUrl('Где метро?', 'ru-RU')).toContain('audio/ru/Где метро.mp3')
  })

  it('keeps a hash out of the path', () => {
    expect(audioUrl('N#1', 'es-ES')).toContain('audio/es/N1.mp3')
  })

  it('drops a percent sign, which the server would read as an escape', () => {
    expect(audioUrl('100%20', 'es-ES')).toContain('audio/es/10020.mp3')
  })

  it('drops quotes, which are not safe on every host', () => {
    expect(audioUrl(`l'a "b"`, 'es-ES')).toContain('audio/es/la b.mp3')
  })

  it('replaces a slash, which would read as a directory', () => {
    expect(audioUrl('да/нет', 'ru-RU')).toContain('audio/ru/да-нет.mp3')
  })
})

// gen-audio.py can't be imported (it needs edge_tts), so apply the .replace()
// chain written in its safe_filename() source to the same inputs.
function pythonSafeFilename(text: string): string {
  const src = readFileSync('scripts/gen-audio.py', 'utf-8')
  const body = src.split('def safe_filename')[1].split('\n\n\n')[0]
  const unescape = (s: string) => s.replace(/\\\\/g, '\\')
  const literal = /("|')((?:\\.|(?!\1)[^\\])*)\1/.source
  const call = new RegExp(`\\.replace\\(${literal}, ${literal.replaceAll('\\1', '\\3')}\\)`, 'g')
  return [...body.matchAll(call)].reduce(
    (acc, [, , from, , to]) => acc.split(unescape(from)).join(unescape(to)),
    text,
  )
}

describe('audio filename parity with scripts/gen-audio.py', () => {
  const inputs = ['Где метро?', 'N#1', '100%20', 'да/нет', 'a\\b', '¿Dónde está?', 'plain', '?#%/\\', "Let's go", 'say "da"']

  it.each(inputs)('audioUrl matches safe_filename for %j', (text) => {
    const file = audioUrl(text, 'ru-RU').split('audio/ru/')[1]
    expect(file).toBe(`${pythonSafeFilename(text)}.mp3`)
  })
})

describe('stopSpeaking', () => {
  it('settles a pending speak() with false instead of hanging', async () => {
    vi.stubGlobal('window', {})
    const pause = vi.fn()
    vi.stubGlobal('Audio', class { onended = null; onerror = null; pause = pause; play = () => new Promise(() => {}) })
    const pending = speak('привет', 'ru-RU')
    stopSpeaking()
    await expect(pending).resolves.toBe(false)
    vi.unstubAllGlobals()
  })
})

describe('speak() when the MP3 is missing', () => {
  afterEach(() => vi.unstubAllGlobals())

  function stubDeviceWithoutMp3() {
    const requested: string[] = []
    const spoken: string[] = []
    vi.stubGlobal('Audio', class {
      onended = null
      onerror: (() => void) | null = null
      constructor(url: string) { requested.push(url) }
      play() {
        queueMicrotask(() => this.onerror?.())
        return new Promise(() => {})
      }
    })
    vi.stubGlobal('SpeechSynthesisUtterance', class {
      onstart?: () => void
      onend?: () => void
      text: string
      constructor(text: string) { this.text = text }
    })
    vi.stubGlobal('window', {
      speechSynthesis: {
        getVoices: () => [{ lang: 'ru-RU' }],
        cancel: () => {},
        speak: (u: { text: string; onstart: () => void; onend: () => void }) => {
          spoken.push(u.text)
          u.onstart()
          u.onend()
        },
      },
    })
    return { requested, spoken }
  }

  it('requests the sanitized filename', async () => {
    const { requested } = stubDeviceWithoutMp3()
    await speak('Где метро?', 'ru-RU')
    expect(requested).toEqual([audioUrl('Где метро?', 'ru-RU')])
  })

  it('falls back to Web Speech with the unsanitized text', async () => {
    const { spoken } = stubDeviceWithoutMp3()
    await speak('Где метро?', 'ru-RU')
    expect(spoken).toEqual(['Где метро?'])
  })

  it('strips control characters and caps the length of Web Speech text', async () => {
    const { spoken } = stubDeviceWithoutMp3()
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    await speak('да\u0000\n\u001bнет' + 'а'.repeat(1000), 'ru-RU')
    expect(spoken).toEqual(['да нет' + 'а'.repeat(494)])
  })

  it('logs the fallback', async () => {
    stubDeviceWithoutMp3()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    await speak('дом', 'ru-RU')
    expect(warn).toHaveBeenCalledWith('[tts] fallback → Web Speech', audioUrl('дом', 'ru-RU'))
  })

  it('resolves false when the device cannot synthesize speech either', async () => {
    stubDeviceWithoutMp3()
    vi.stubGlobal('window', {})
    await expect(speak('Где метро?', 'ru-RU')).resolves.toBe(false)
  })
})

describe('MP3 reuse', () => {
  function stubAudio(outcome: 'ended' | 'error') {
    const created: string[] = []
    vi.stubGlobal('window', {})
    vi.stubGlobal('Audio', class {
      onended: (() => void) | null = null
      onerror: (() => void) | null = null
      paused = true
      currentTime = 0
      constructor(url: string) { created.push(url) }
      pause() { this.paused = true }
      play() {
        this.paused = false
        queueMicrotask(() => {
          this.paused = true
          if (outcome === 'ended') this.onended?.()
          else this.onerror?.()
        })
        return Promise.resolve()
      }
    })
    return created
  }

  afterEach(() => vi.unstubAllGlobals())

  it('loads an MP3 once when the same text is spoken twice', async () => {
    const created = stubAudio('ended')
    await speak('дом', 'ru-RU')
    await speak('дом', 'ru-RU')
    expect(created).toEqual([audioUrl('дом', 'ru-RU')])
  })

  it('retries an MP3 that failed to load', async () => {
    const created = stubAudio('error')
    await speak('кот', 'ru-RU')
    await speak('кот', 'ru-RU')
    expect(created).toHaveLength(2)
  })
})
