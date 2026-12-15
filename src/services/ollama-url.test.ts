import { describe, expect, it } from 'vitest'
import { assertLanResolution, toCspOllamaOrigin } from './ollama-url'

describe('toCspOllamaOrigin', () => {
  it.each([
    ['http://localhost:11434', 'http://localhost:11434'],
    ['http://127.0.0.1:11434/', 'http://127.0.0.1:11434'],
    ['https://192.168.1.20:11434', 'https://192.168.1.20:11434'],
    ['https://172.20.1.1', 'https://172.20.1.1'],
    ['https://box.local:11434', 'https://box.local:11434'],
  ])('accepts %s', (input, expected) => {
    expect(toCspOllamaOrigin(input)).toBe(expected)
  })

  it.each([
    'https://evil.example.com',
    'http://172.32.0.1',
    'http://8.8.8.8',
    // plain http on a LAN host builds fine but is blocked at runtime (isSecureEndpoint)
    'http://192.168.1.20:11434',
    'http://10.0.0.5:11434',
    'http://localhost.evil.com',
    "http://localhost:11434; script-src *",
    'ftp://localhost',
    'not a url',
  ])('rejects %s', (input) => {
    expect(() => toCspOllamaOrigin(input)).toThrow()
  })
})

describe('assertLanResolution', () => {
  const resolvesTo = (...addresses: string[]) => async () => addresses.map((address) => ({ address }))

  it.each([['192.168.1.20'], ['127.0.0.1'], ['::1'], ['fe80::1%eth0'], ['fd12:3456::1']])(
    'accepts a .local name resolving to %s',
    async (address) => {
      await expect(assertLanResolution('https://box.local', resolvesTo(address))).resolves.toBeUndefined()
    },
  )

  it.each([[['8.8.8.8']], [['192.168.1.20', '8.8.8.8']], [['2606:4700::1111']], [['::ffff:8.8.8.8']], [[]]])(
    'rejects a .local name resolving to %j',
    async (addresses) => {
      await expect(assertLanResolution('https://box.local', resolvesTo(...addresses))).rejects.toThrow()
    },
  )

  it('rejects a .local name that cannot be resolved', async () => {
    const fail = () => Promise.reject(new Error('ENOTFOUND'))
    await expect(assertLanResolution('https://box.local', fail)).rejects.toThrow()
  })
})
