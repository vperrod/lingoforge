// Build-time guard for VITE_OLLAMA_URL, which vite.config.ts templates into the
// CSP connect-src. Only local/LAN hosts are accepted so a tampered build env
// can't widen the policy to an arbitrary origin.
const LAN_V4 = [
  /^127\./,
  /^10\./,
  /^192\.168\./,
  /^172\.(1[6-9]|2\d|3[01])\./,
  /^169\.254\./,
]

export function isLocalHost(hostname: string): boolean {
  if (hostname === 'localhost' || hostname === '[::1]' || hostname.endsWith('.local')) return true
  return /^\d{1,3}(\.\d{1,3}){3}$/.test(hostname) && LAN_V4.some((re) => re.test(hostname))
}

// Link-local (fe80::/10) and unique-local (fc00::/7); mDNS often answers with these.
const LAN_V6 = /^(::1$|fe[89ab][0-9a-f]:|f[cd][0-9a-f]{2}:)/i

// A .local name passes isLocalHost on its suffix alone, so check where it actually points.
// shortcut: build-time only (browsers can't resolve DNS), so a later re-point relies on the https requirement.
export async function assertLanResolution(
  origin: string,
  lookup: (hostname: string) => Promise<{ address: string }[]>,
): Promise<void> {
  const { hostname } = new URL(origin)
  if (!hostname.endsWith('.local')) return
  const addresses = await lookup(hostname).catch(() => [])
  const isLan = ({ address }: { address: string }) => LAN_V6.test(address) || LAN_V4.some((re) => re.test(address))
  if (addresses.length === 0 || !addresses.every(isLan)) {
    const found = addresses.map((a) => a.address).join(', ') || 'nothing'
    throw new Error(`VITE_OLLAMA_URL host ${hostname} must resolve only to LAN addresses, got ${found}`)
  }
}

/** Returns the bare origin to put in the CSP, or throws if the URL isn't a local/LAN origin. */
export function toCspOllamaOrigin(raw: string): string {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    throw new Error(`VITE_OLLAMA_URL is not a valid URL: ${JSON.stringify(raw)}`)
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error(`VITE_OLLAMA_URL must be http(s): ${JSON.stringify(raw)}`)
  }
  if (!isLocalHost(url.hostname)) {
    throw new Error(`VITE_OLLAMA_URL host must be localhost or a LAN address: ${JSON.stringify(raw)}`)
  }
  // Same rule as isSecureEndpoint in ollama.ts: plain http only for loopback, or every AI request is blocked at runtime.
  if (url.protocol === 'http:' && !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) {
    throw new Error(`VITE_OLLAMA_URL must use https unless the host is localhost: ${JSON.stringify(raw)}`)
  }
  return url.origin
}
