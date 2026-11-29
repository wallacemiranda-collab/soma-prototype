const productionSupabaseUrl = 'https://trlwhngxqfgksiponpzk.supabase.co'
const productionOrigins = new Set([
  'https://endoplus.vercel.app',
  'https://endo-plus.vercel.app',
])

export function isAllowedCgmPdfOrigin(origin, { configuredOrigins = '', supabaseUrl = '' } = {}) {
  const configured = configuredOrigins
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean)
  if (configured.includes(origin)) return true
  if (supabaseUrl === productionSupabaseUrl) return productionOrigins.has(origin)

  try {
    const url = new URL(origin)
    if (url.protocol === 'http:' && ['localhost:5173', '127.0.0.1:5173'].includes(url.host)) return true
    return url.protocol === 'https:' && (
      url.hostname === 'endoplus.vercel.app'
      || /^soma-prototype-[a-z0-9-]+-wallace-miranda-s-projects\.vercel\.app$/i.test(url.hostname)
      || /^endoplus-[a-z0-9-]+-wallace-miranda-s-projects\.vercel\.app$/i.test(url.hostname)
    )
  } catch {
    return false
  }
}
