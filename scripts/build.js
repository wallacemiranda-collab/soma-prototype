import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const phase3Branch = 'codex/fase3-previa'
const reminderHomologationBranch = 'codex/fase3-lembretes'
const doctorDemoBranch = 'codex/doctor-demo-preview'
const doctorDemoBranches = new Set([
  doctorDemoBranch,
  'codex/resumo-profissional-demo',
])
const calculatorPreviewBranches = new Set([
  'codex/fase8-privacidade',
  'codex/publicar-calculadoras',
  'codex/prevent-frax-mayo-findrisc',
])
const calculatorPreviewProject = 'ctcsolobseerqnddahun'
const calculatorProductionProject = 'trlwhngxqfgksiponpzk'
const reminderHomologationEnvironment = {
  VITE_DOCTOR_DEMO_ENABLED: 'false',
  VITE_DOCTOR_DEMO_PREVIEW: 'false',
  VITE_CALCULATORS_ENABLED: 'false',
  VITE_GLP1_TREATMENT_ENABLED: 'false',
  VITE_DEVICE_IMPORT_ENABLED: 'false',
  VITE_HOMOLOGATION_ENABLED: 'true',
  VITE_REMINDERS_HOMOLOGATION_ENABLED: 'true',
  VITE_CLINICAL_INTEGRATION_ENABLED: 'false',
  VITE_CLINICAL_PREVIEW_ENABLED: 'false',
  VITE_PHASE3_PREVIEW_ENABLED: 'false',
  VITE_GOOGLE_AUTH_ENABLED: 'false',
}
const phase3Environment = {
  VITE_PHASE3_PREVIEW_ENABLED: 'true',
  VITE_GLP1_TREATMENT_ENABLED: 'false',
  VITE_DEVICE_IMPORT_ENABLED: 'false',
  VITE_SUPABASE_URL: '',
  VITE_SUPABASE_ANON_KEY: '',
  VITE_HOMOLOGATION_ENABLED: 'false',
  VITE_CLINICAL_PREVIEW_ENABLED: 'false',
  VITE_CLINICAL_INTEGRATION_ENABLED: 'false',
  VITE_GOOGLE_AUTH_ENABLED: 'false',
}
const doctorDemoEnvironment = {
  VITE_DOCTOR_DEMO_ENABLED: 'true',
  VITE_DOCTOR_DEMO_PREVIEW: 'true',
  VITE_SUPABASE_URL: '',
  VITE_SUPABASE_ANON_KEY: '',
  VITE_CALCULATORS_ENABLED: 'true',
  VITE_PHASE3_PREVIEW_ENABLED: 'false',
  VITE_GLP1_TREATMENT_ENABLED: 'false',
  VITE_DEVICE_IMPORT_ENABLED: 'false',
  VITE_HOMOLOGATION_ENABLED: 'false',
  VITE_CLINICAL_PREVIEW_ENABLED: 'false',
  VITE_CLINICAL_INTEGRATION_ENABLED: 'false',
  VITE_REMINDERS_HOMOLOGATION_ENABLED: 'false',
  VITE_GOOGLE_AUTH_ENABLED: 'false',
}
const calculatorPreviewEnvironment = {
  VITE_CALCULATORS_ENABLED: 'true',
  VITE_GLP1_TREATMENT_ENABLED: 'false',
  VITE_DEVICE_IMPORT_ENABLED: 'false',
  VITE_HOMOLOGATION_ENABLED: 'true',
  VITE_CLINICAL_INTEGRATION_ENABLED: 'true',
  VITE_CLINICAL_PREVIEW_ENABLED: 'false',
  VITE_PHASE3_PREVIEW_ENABLED: 'false',
  VITE_REMINDERS_HOMOLOGATION_ENABLED: 'false',
  VITE_GOOGLE_AUTH_ENABLED: 'false',
}

function hasPublicSupabaseKey(value) {
  if (value?.startsWith('sb_publishable_')) return true
  const payload = value?.split('.')[1]
  if (!payload) return false
  try {
    const decoded = Buffer.from(payload, 'base64url').toString('utf8')
    return JSON.parse(decoded).role === 'anon'
  } catch {
    return false
  }
}

function hasForbiddenClientKey(environment) {
  return Object.keys(environment).some(
    (key) =>
      key.startsWith('VITE_') &&
      /(SERVICE_ROLE|SECRET|PRIVATE|PASSWORD)/i.test(key) &&
      environment[key],
  )
}

export function getBuildEnvironment(environment = process.env) {
  const env = { ...environment }
  const isVercelPreview = env.VERCEL === '1' && env.VERCEL_ENV === 'preview'
  const isVercelProduction =
    env.VERCEL === '1' && env.VERCEL_ENV === 'production'

  if (isVercelPreview && !env.VERCEL_GIT_COMMIT_REF)
    throw new Error('Preview builds require Vercel Git branch metadata.')

  const isPhase3Preview =
    isVercelPreview && env.VERCEL_GIT_COMMIT_REF === phase3Branch
  const isDoctorDemoPreview =
    isVercelPreview && doctorDemoBranches.has(env.VERCEL_GIT_COMMIT_REF)
  const isCalculatorPreview =
    isVercelPreview && calculatorPreviewBranches.has(env.VERCEL_GIT_COMMIT_REF)
  const isReminderHomologationPreview =
    isVercelPreview && env.VERCEL_GIT_COMMIT_REF === reminderHomologationBranch
  const isCalculatorProduction = isVercelProduction

  if (isDoctorDemoPreview) {
    if (hasForbiddenClientKey(env))
      throw new Error('Professional demo previews cannot expose client-side secrets.')
    Object.assign(env, doctorDemoEnvironment)
  }
  else if (isPhase3Preview) Object.assign(env, phase3Environment)
  else if (isCalculatorPreview) {
    if (
      env.VITE_SUPABASE_URL !== `https://${calculatorPreviewProject}.supabase.co` ||
      !env.VITE_SUPABASE_ANON_KEY?.startsWith('sb_publishable_') ||
      hasForbiddenClientKey(env)
    )
      throw new Error(
        'Calculator preview builds require only the homologation URL and a public staging key.',
      )
    Object.assign(env, calculatorPreviewEnvironment)
  } else if (isReminderHomologationPreview) {
    if (
      env.VITE_SUPABASE_URL !== `https://${calculatorPreviewProject}.supabase.co` ||
      !env.VITE_SUPABASE_ANON_KEY?.startsWith('sb_publishable_') ||
      hasForbiddenClientKey(env)
    )
      throw new Error(
        'Reminder previews require only the homologation URL and a public staging key.',
      )
    Object.assign(env, reminderHomologationEnvironment)
  } else if (isCalculatorProduction) {
    if (
      env.VITE_SUPABASE_URL !== `https://${calculatorProductionProject}.supabase.co` ||
      !hasPublicSupabaseKey(env.VITE_SUPABASE_ANON_KEY) ||
      hasForbiddenClientKey(env)
    )
      throw new Error(
        'Production calculator builds require the production URL and only a public Supabase key.',
      )
    Object.assign(env, {
      VITE_DOCTOR_DEMO_ENABLED: 'false',
      VITE_DOCTOR_DEMO_PREVIEW: 'false',
      VITE_CALCULATORS_ENABLED: 'true',
      VITE_HOMOLOGATION_ENABLED: 'false',
      VITE_CLINICAL_INTEGRATION_ENABLED: 'true',
      VITE_CLINICAL_PREVIEW_ENABLED: 'false',
      VITE_PHASE3_PREVIEW_ENABLED: 'false',
      VITE_REMINDERS_HOMOLOGATION_ENABLED: 'false',
      VITE_GLP1_TREATMENT_ENABLED: 'false',
      VITE_DEVICE_IMPORT_ENABLED: 'false',
    })
  } else if (isVercelPreview) {
    env.VITE_DOCTOR_DEMO_ENABLED = 'false'
    env.VITE_DOCTOR_DEMO_PREVIEW = 'false'
    env.VITE_PHASE3_PREVIEW_ENABLED = 'false'
    env.VITE_REMINDERS_HOMOLOGATION_ENABLED = 'false'
    env.VITE_CALCULATORS_ENABLED = 'false'
    env.VITE_GLP1_TREATMENT_ENABLED = 'false'
    env.VITE_DEVICE_IMPORT_ENABLED = 'false'
  }

  const isReminderProductionEnabled =
    isVercelProduction && env.VITE_REMINDERS_PRODUCTION_ENABLED === 'true'
  if (isReminderProductionEnabled && !env.VITE_REMINDER_VAPID_PUBLIC_KEY)
    throw new Error(
      'Production reminder builds require the public VAPID key.',
    )
  env.VITE_REMINDERS_PRODUCTION_ENABLED =
    isReminderProductionEnabled ? 'true' : 'false'

  return {
    env,
    isPhase3Preview,
    isDoctorDemoPreview,
    isCalculatorPreview,
    isReminderHomologationPreview,
    isCalculatorProduction,
    isReminderProductionEnabled,
  }
}

export function createReminderPreviewManifest(manifest) {
  return {
    ...manifest,
    id: '/endo-reminders-preview',
    name: 'Endo + Lembretes (Homologação)',
    short_name: 'Endo+ Teste',
    description:
      'Prévia de lembretes do Endo +. Use somente contas e dados fictícios.',
    start_url: '/lembretes',
    scope: '/',
    display: 'standalone',
  }
}

export function createReminderProductionManifest(manifest) {
  const productionIconBySize = {
    180: '/icons/endo-180.png',
    192: '/icons/endo-192.png',
    512: '/icons/endo-512.png',
  }
  return {
    ...manifest,
    id: '/endo-reminders',
    name: 'Endo+',
    short_name: 'Endo+',
    description: 'Lembretes pessoais do Endo +.',
    start_url: '/lembretes',
    scope: '/',
    display: 'standalone',
    icons: (manifest.icons ?? [])
      .map((icon) => {
        const size = Number.parseInt(icon.sizes ?? '', 10)
        return productionIconBySize[size]
          ? { ...icon, src: productionIconBySize[size] }
          : null
      })
      .filter(Boolean),
  }
}

export function createReminderManifestForBuild(
  manifest,
  { isReminderHomologationPreview, isReminderProductionEnabled },
) {
  if (isReminderProductionEnabled)
    return createReminderProductionManifest(manifest)
  if (isReminderHomologationPreview)
    return createReminderPreviewManifest(manifest)
  return manifest
}

export function createReminderServiceWorker(source, productionEnabled) {
  const marker = '__ENDO_REMINDERS_PRODUCTION_ENABLED__'
  if (!source.includes(marker))
    throw new Error('Reminder service worker production marker is missing.')
  return source.replaceAll(marker, productionEnabled ? 'true' : 'false')
}

export function createProductionPwaHtml(html, productionEnabled) {
  if (!productionEnabled) return html
  const closingHead = html.match(/<\/head>/i)?.[0]
  if (!closingHead) throw new Error('Build HTML is missing its closing head tag.')
  const tags = [
    '<link rel="manifest" href="/manifest.webmanifest" />',
    '<meta name="apple-mobile-web-app-capable" content="yes" />',
  ].join('\n    ')
  return html.replace(closingHead, `${tags}\n  ${closingHead}`)
}

export function build() {
  const {
    env,
    isPhase3Preview,
    isDoctorDemoPreview,
    isReminderHomologationPreview,
    isReminderProductionEnabled,
  } = getBuildEnvironment()
  const result = spawnSync(
    process.execPath,
    [resolve('node_modules/vite/bin/vite.js'), 'build'],
    { env, stdio: 'inherit' },
  )

  if (result.error) throw result.error
  if (result.status !== 0) process.exit(result.status ?? 1)

  const builtIndexPath = resolve('dist/index.html')
  const builtIndex = createProductionPwaHtml(
    readFileSync(builtIndexPath, 'utf8'),
    isReminderProductionEnabled,
  )
  writeFileSync(builtIndexPath, builtIndex)
  if (
    !/<link rel="apple-touch-icon" href="\/apple-touch-icon\.png"\s*\/>/.test(
      builtIndex,
    ) ||
    !/<meta name="apple-mobile-web-app-title" content="Endo\+"\s*\/>/.test(
      builtIndex,
    )
  )
    throw new Error('The iOS home screen icon metadata is missing from the build.')
  readFileSync(resolve('dist/apple-touch-icon.png'))
  if (
    isReminderProductionEnabled &&
    (!/<link rel="manifest" href="\/manifest\.webmanifest"\s*\/>/.test(
      builtIndex,
    ) ||
      !/<meta name="apple-mobile-web-app-capable" content="yes"\s*\/>/.test(
        builtIndex,
      ))
  )
    throw new Error('Production PWA metadata is missing from the build.')
  if (
    !isReminderProductionEnabled &&
    /<link rel="manifest" href="\/manifest\.webmanifest"|<meta name="apple-mobile-web-app-capable"/.test(
      builtIndex,
    )
  )
    throw new Error('PWA metadata must remain opt-in outside production reminders.')

  const reminderWorkerPath = resolve('dist/patient-reminders-sw.js')
  writeFileSync(
    reminderWorkerPath,
    createReminderServiceWorker(
      readFileSync(reminderWorkerPath, 'utf8'),
      isReminderProductionEnabled,
    ),
  )

  if (isReminderProductionEnabled) {
    for (const size of [180, 192, 512]) {
      copyFileSync(
        resolve(`dist/icons/endo-preview-${size}.png`),
        resolve(`dist/icons/endo-${size}.png`),
      )
    }
  }

  if (isReminderProductionEnabled || isReminderHomologationPreview) {
    const manifestPath = resolve('dist/manifest.webmanifest')
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
    writeFileSync(
      manifestPath,
      `${JSON.stringify(
        createReminderManifestForBuild(manifest, {
          isReminderHomologationPreview,
          isReminderProductionEnabled,
        }),
        null,
        2,
      )}\n`,
    )
  }

  if (isPhase3Preview || isDoctorDemoPreview || isReminderHomologationPreview) {
    mkdirSync(resolve('dist'), { recursive: true })
    writeFileSync(resolve('dist/robots.txt'), 'User-agent: *\nDisallow: /\n')
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
)
  build()
