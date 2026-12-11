import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import {
  isPhase3PreviewHost,
  readPhase3Preview,
} from '../src/lib/phase3Preview.js'
import {
  createReminderManifestForBuild,
  createReminderPreviewManifest,
  createReminderProductionManifest,
  createProductionPwaHtml,
  createReminderServiceWorker,
  getBuildEnvironment,
} from '../scripts/build.js'
import { collectPhase3Files } from './phase3/package.mjs'

const root = new URL('../', import.meta.url).pathname
test('preview is opt-in, local or isolated, and rejects every backend connection', () => {
  const env = { VITE_PHASE3_PREVIEW_ENABLED: 'true' }
  for (const host of [
    'localhost',
    '127.0.0.1',
    'soma-prototype-nc87-abc123-wallace-miranda-s-projects.vercel.app',
    'soma-prototype-nc87-git-codex-fase3-previa-wallace-miranda-s-projects.vercel.app',
  ])
    assert.equal(readPhase3Preview(env, host).allowed, true)
  for (const host of [
    'endoplus.vercel.app',
    'endo-plus.vercel.app',
    'soma-prototype-nc87.vercel.app',
    'soma-prototype-nc87-git-main-wallace-miranda-s-projects.vercel.app',
    'soma-prototype-nc87-wallace-miranda-s-projects.vercel.app',
    'evil.example',
  ])
    assert.equal(readPhase3Preview(env, host).allowed, false)
  assert.equal(isPhase3PreviewHost('endoplus.vercel.app'), false)
  assert.equal(readPhase3Preview({}, 'localhost').requested, false)
  for (const patch of [
    { VITE_SUPABASE_URL: 'https://trlwhngxqfgksiponpzk.supabase.co' },
    { VITE_SUPABASE_ANON_KEY: 'some-key' },
    { VITE_GOOGLE_AUTH_ENABLED: 'true' },
    { VITE_CLINICAL_INTEGRATION_ENABLED: 'true' },
    { VITE_HOMOLOGATION_ENABLED: 'true' },
  ])
    assert.equal(
      readPhase3Preview({ ...env, ...patch }, 'localhost').allowed,
      false,
    )
  const client = readFileSync(
    new URL('../src/lib/supabaseClient.js', import.meta.url),
    'utf8',
  )
  assert.match(client, /configured && !phase3Preview.requested/)
})
test('only the isolated Vercel preview branch receives demo build settings', () => {
  const source = {
    VERCEL: '1',
    VERCEL_ENV: 'preview',
    VERCEL_GIT_COMMIT_REF: 'codex/fase3-previa',
    VITE_SUPABASE_URL: 'https://production.example.invalid',
    VITE_SUPABASE_ANON_KEY: 'must-not-reach-the-preview-build',
    VITE_GOOGLE_AUTH_ENABLED: 'true',
    VITE_PHASE3_PREVIEW_ENABLED: 'true',
  }
  const built = getBuildEnvironment(source)
  assert.equal(built.isPhase3Preview, true)
  assert.equal(built.env.VITE_PHASE3_PREVIEW_ENABLED, 'true')
  assert.equal(built.env.VITE_SUPABASE_URL, '')
  assert.equal(built.env.VITE_SUPABASE_ANON_KEY, '')
  assert.equal(built.env.VITE_CLINICAL_INTEGRATION_ENABLED, 'false')
  assert.equal(built.env.VITE_HOMOLOGATION_ENABLED, 'false')
  assert.equal(built.env.VITE_GOOGLE_AUTH_ENABLED, 'false')
  assert.equal(built.env.VITE_PHASE3_PREVIEW_ENABLED, 'true')
  assert.equal(source.VITE_SUPABASE_URL, 'https://production.example.invalid')

  const production = getBuildEnvironment({
    ...source,
    VERCEL_ENV: 'production',
    VERCEL_GIT_COMMIT_REF: 'main',
    VITE_SUPABASE_URL: 'https://trlwhngxqfgksiponpzk.supabase.co',
    VITE_SUPABASE_ANON_KEY: 'sb_publishable_production_test_key',
  })
  assert.equal(production.isPhase3Preview, false)
  assert.equal(production.env.VITE_PHASE3_PREVIEW_ENABLED, 'false')
  assert.equal(production.env.VITE_SUPABASE_URL, 'https://trlwhngxqfgksiponpzk.supabase.co')
  assert.equal(production.env.VITE_SUPABASE_ANON_KEY, 'sb_publishable_production_test_key')
  assert.equal(production.env.VITE_CALCULATORS_ENABLED, 'true')
  const otherPreview = getBuildEnvironment({
    ...source,
    VERCEL_GIT_COMMIT_REF: 'codex/fase2-previa',
  })
  assert.equal(otherPreview.isPhase3Preview, false)
  assert.equal(otherPreview.env.VITE_PHASE3_PREVIEW_ENABLED, 'false')
  assert.throws(
    () => getBuildEnvironment({ VERCEL: '1', VERCEL_ENV: 'preview' }),
    /branch metadata/,
  )
})
test('GLP-1 and CGM features stay disabled outside the review preview', () => {
  const source = {
    VERCEL: '1',
    VERCEL_ENV: 'production',
    VERCEL_GIT_COMMIT_REF: 'main',
    VITE_SUPABASE_URL: 'https://trlwhngxqfgksiponpzk.supabase.co',
    VITE_SUPABASE_ANON_KEY: 'sb_publishable_production_key',
    VITE_GLP1_TREATMENT_ENABLED: 'true',
    VITE_DEVICE_IMPORT_ENABLED: 'true',
  }
  const production = getBuildEnvironment(source)
  assert.equal(production.env.VITE_GLP1_TREATMENT_ENABLED, 'false')
  assert.equal(production.env.VITE_DEVICE_IMPORT_ENABLED, 'false')

  const normalPreview = getBuildEnvironment({
    ...source,
    VERCEL_ENV: 'preview',
    VERCEL_GIT_COMMIT_REF: 'codex/fase10-11-release',
  })
  assert.equal(normalPreview.env.VITE_GLP1_TREATMENT_ENABLED, 'false')
  assert.equal(normalPreview.env.VITE_DEVICE_IMPORT_ENABLED, 'false')
})
test('FIB-4 preview is limited to the homologation branch and backend', () => {
  const source = {
    VERCEL: '1',
    VERCEL_ENV: 'preview',
    VERCEL_GIT_COMMIT_REF: 'codex/fase8-privacidade',
    VITE_SUPABASE_URL: 'https://ctcsolobseerqnddahun.supabase.co',
    VITE_SUPABASE_ANON_KEY: 'sb_publishable_staging_key',
  }
  const built = getBuildEnvironment(source)
  assert.equal(built.isCalculatorPreview, true)
  assert.equal(built.env.VITE_CALCULATORS_ENABLED, 'true')
  assert.equal(built.env.VITE_HOMOLOGATION_ENABLED, 'true')
  assert.equal(built.env.VITE_CLINICAL_INTEGRATION_ENABLED, 'true')
  assert.equal(built.env.VITE_REMINDERS_HOMOLOGATION_ENABLED, 'false')

  for (const patch of [
    { VITE_SUPABASE_URL: 'https://trlwhngxqfgksiponpzk.supabase.co' },
    { VITE_SUPABASE_URL: 'https://unrelated.supabase.co' },
    { VITE_SUPABASE_ANON_KEY: 'sb_secret_not_for_browsers' },
    { VITE_SUPABASE_SECRET_KEY: 'must-not-be-exposed' },
  ])
    assert.throws(
      () => getBuildEnvironment({ ...source, ...patch }),
      /homologation URL and a public staging key/,
    )

  const regularPreview = getBuildEnvironment({
    ...source,
    VERCEL_GIT_COMMIT_REF: 'codex/another-feature',
    VITE_CALCULATORS_ENABLED: 'true',
  })
  assert.equal(regularPreview.env.VITE_CALCULATORS_ENABLED, 'false')
})

test('calculator release branch uses only the homologation backend in preview', () => {
  const built = getBuildEnvironment({
    VERCEL: '1',
    VERCEL_ENV: 'preview',
    VERCEL_GIT_COMMIT_REF: 'codex/publicar-calculadoras',
    VITE_SUPABASE_URL: 'https://ctcsolobseerqnddahun.supabase.co',
    VITE_SUPABASE_ANON_KEY: 'sb_publishable_staging_key',
  })
  assert.equal(built.isCalculatorPreview, true)
  assert.equal(built.env.VITE_CALCULATORS_ENABLED, 'true')
  assert.equal(built.env.VITE_HOMOLOGATION_ENABLED, 'true')
})

test('PREVENT, FRAX, Mayo and patient FINDRISC preview uses only homologation', () => {
  const source = {
    VERCEL: '1',
    VERCEL_ENV: 'preview',
    VERCEL_GIT_COMMIT_REF: 'codex/prevent-frax-mayo-findrisc',
    VITE_SUPABASE_URL: 'https://ctcsolobseerqnddahun.supabase.co',
    VITE_SUPABASE_ANON_KEY: 'sb_publishable_staging_key',
    VITE_GOOGLE_AUTH_ENABLED: 'true',
  }
  const built = getBuildEnvironment(source)
  assert.equal(built.isCalculatorPreview, true)
  assert.equal(built.env.VITE_CALCULATORS_ENABLED, 'true')
  assert.equal(built.env.VITE_HOMOLOGATION_ENABLED, 'true')
  assert.equal(built.env.VITE_CLINICAL_INTEGRATION_ENABLED, 'true')
  assert.equal(built.env.VITE_GOOGLE_AUTH_ENABLED, 'false')
  assert.throws(
    () => getBuildEnvironment({
      ...source,
      VITE_SUPABASE_URL: 'https://trlwhngxqfgksiponpzk.supabase.co',
    }),
    /homologation URL and a public staging key/,
  )
})

test('patient reminder preview is isolated to its own branch and homologation backend', () => {
  const source = {
    VERCEL: '1',
    VERCEL_ENV: 'preview',
    VERCEL_GIT_COMMIT_REF: 'codex/fase3-lembretes',
    VITE_SUPABASE_URL: 'https://ctcsolobseerqnddahun.supabase.co',
    VITE_SUPABASE_ANON_KEY: 'sb_publishable_homologation_test_key',
    VITE_REMINDERS_HOMOLOGATION_ENABLED: 'false',
    VITE_GOOGLE_AUTH_ENABLED: 'true',
  }
  const built = getBuildEnvironment(source)
  assert.equal(built.isReminderHomologationPreview, true)
  assert.equal(built.env.VITE_HOMOLOGATION_ENABLED, 'true')
  assert.equal(built.env.VITE_REMINDERS_HOMOLOGATION_ENABLED, 'true')
  assert.equal(built.env.VITE_CALCULATORS_ENABLED, 'false')
  assert.equal(built.env.VITE_CLINICAL_INTEGRATION_ENABLED, 'false')
  assert.equal(built.env.VITE_PHASE3_PREVIEW_ENABLED, 'false')
  assert.equal(built.env.VITE_GOOGLE_AUTH_ENABLED, 'false')
  assert.throws(
    () => getBuildEnvironment({
      ...source,
      VITE_SUPABASE_URL: 'https://trlwhngxqfgksiponpzk.supabase.co',
    }),
    /Reminder previews require only the homologation URL and a public staging key/,
  )
  assert.throws(
    () => getBuildEnvironment({
      ...source,
      VITE_SUPABASE_ANON_KEY: 'sb_secret_not_for_browsers',
    }),
    /Reminder previews require only the homologation URL and a public staging key/,
  )

  const otherPreview = getBuildEnvironment({
    ...source,
    VERCEL_GIT_COMMIT_REF: 'codex/other-preview',
  })
  assert.equal(otherPreview.isReminderHomologationPreview, false)
  assert.equal(otherPreview.env.VITE_REMINDERS_HOMOLOGATION_ENABLED, 'false')
})

test('reminder preview manifest opens the reminder route as a standalone app', () => {
  const manifest = createReminderPreviewManifest({
    id: '/endo-phase3-preview',
    name: 'Endo + Prévia',
    short_name: 'Endo+ Prévia',
    start_url: '/instalar',
    scope: '/',
    display: 'standalone',
    icons: [{ src: '/icons/endo-preview-192.png', sizes: '192x192' }],
  })

  assert.equal(manifest.id, '/endo-reminders-preview')
  assert.equal(manifest.start_url, '/lembretes')
  assert.equal(manifest.scope, '/')
  assert.equal(manifest.display, 'standalone')
  assert.equal(manifest.short_name, 'Endo+ Teste')
  assert.equal(manifest.icons.length, 1)
})

test('production reminder manifest is branded and generated only for the production flag', () => {
  const base = {
    id: '/endo-phase3-preview',
    name: 'Endo + Prévia',
    short_name: 'Endo+ Prévia',
    start_url: '/instalar',
    scope: '/',
    display: 'standalone',
    icons: [
      { src: '/icons/endo-preview-180.png', sizes: '180x180' },
      { src: '/icons/endo-preview-192.png', sizes: '192x192' },
      { src: '/icons/endo-preview-512.png', sizes: '512x512' },
    ],
  }
  const production = createReminderProductionManifest(base)
  assert.equal(production.name, 'Endo+')
  assert.equal(production.short_name, 'Endo+')
  assert.equal(production.start_url, '/lembretes')
  assert.equal(production.scope, '/')
  assert.equal(production.display, 'standalone')
  assert.deepEqual(
    production.icons.map((icon) => icon.src),
    ['/icons/endo-180.png', '/icons/endo-192.png', '/icons/endo-512.png'],
  )
  assert.doesNotMatch(JSON.stringify(production), /prévia|endo-preview/i)
  assert.deepEqual(
    createReminderManifestForBuild(base, {
      isReminderHomologationPreview: false,
      isReminderProductionEnabled: false,
    }),
    base,
  )
  assert.equal(
    createReminderManifestForBuild(base, {
      isReminderHomologationPreview: false,
      isReminderProductionEnabled: true,
    }).start_url,
    '/lembretes',
  )
})

test('iOS home screen metadata points to the 180px production icon', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8')
  const icon = readFileSync(
    new URL('../public/apple-touch-icon.png', import.meta.url),
  )

  assert.match(html, /<link rel="apple-touch-icon" href="\/apple-touch-icon\.png" \/>/)
  assert.match(
    html,
    /<meta name="apple-mobile-web-app-title" content="Endo\+" \/>/,
  )
  assert.equal(icon.readUInt32BE(16), 180)
  assert.equal(icon.readUInt32BE(20), 180)
})

test('production-only PWA tags are absent from preview HTML', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8')
  const preview = createProductionPwaHtml(html, false)
  const production = createProductionPwaHtml(html, true)

  assert.equal(preview, html)
  assert.doesNotMatch(preview, /<link rel="manifest"/)
  assert.doesNotMatch(preview, /apple-mobile-web-app-capable/)
  assert.match(production, /<link rel="manifest" href="\/manifest\.webmanifest" \/>/)
  assert.match(
    production,
    /<meta name="apple-mobile-web-app-capable" content="yes" \/>/,
  )
})

test('production calculator builds require the official backend and a public key', () => {
  const source = {
    VERCEL: '1',
    VERCEL_ENV: 'production',
    VITE_SUPABASE_URL: 'https://trlwhngxqfgksiponpzk.supabase.co',
    VITE_SUPABASE_ANON_KEY: 'sb_publishable_production_key',
    VITE_REMINDERS_HOMOLOGATION_ENABLED: 'true',
  }
  const built = getBuildEnvironment(source)
  assert.equal(built.isCalculatorProduction, true)
  assert.equal(built.env.VITE_CALCULATORS_ENABLED, 'true')
  assert.equal(built.env.VITE_HOMOLOGATION_ENABLED, 'false')
  assert.equal(built.env.VITE_CLINICAL_INTEGRATION_ENABLED, 'true')
  assert.equal(built.env.VITE_REMINDERS_HOMOLOGATION_ENABLED, 'false')
  assert.equal(built.env.VITE_REMINDERS_PRODUCTION_ENABLED, 'false')
  assert.equal(built.isReminderProductionEnabled, false)

  for (const patch of [
    { VITE_SUPABASE_URL: 'https://ctcsolobseerqnddahun.supabase.co' },
    { VITE_SUPABASE_URL: 'https://unrelated.supabase.co' },
    { VITE_SUPABASE_ANON_KEY: 'sb_secret_not_for_browsers' },
    { VITE_SUPABASE_SERVICE_ROLE_KEY: 'must-not-be-exposed' },
  ])
    assert.throws(
      () => getBuildEnvironment({ ...source, ...patch }),
      /Production calculator builds require the production URL and only a public Supabase key/,
    )
})

test('production reminders require an explicit flag and public VAPID key', () => {
  const production = {
    VERCEL: '1',
    VERCEL_ENV: 'production',
    VERCEL_GIT_COMMIT_REF: 'main',
    VITE_SUPABASE_URL: 'https://trlwhngxqfgksiponpzk.supabase.co',
    VITE_SUPABASE_ANON_KEY: 'sb_publishable_production_key',
  }
  const disabled = getBuildEnvironment(production)
  assert.equal(disabled.isReminderProductionEnabled, false)
  assert.equal(disabled.env.VITE_REMINDERS_PRODUCTION_ENABLED, 'false')

  const enabled = getBuildEnvironment({
    ...production,
    VITE_REMINDERS_PRODUCTION_ENABLED: 'true',
    VITE_REMINDER_VAPID_PUBLIC_KEY: 'public-vapid-key',
  })
  assert.equal(enabled.isReminderProductionEnabled, true)
  assert.equal(enabled.env.VITE_REMINDERS_PRODUCTION_ENABLED, 'true')
  assert.throws(
    () =>
      getBuildEnvironment({
        ...production,
        VITE_REMINDERS_PRODUCTION_ENABLED: 'true',
      }),
    /public VAPID key/,
  )

  const preview = getBuildEnvironment({
    ...production,
    VERCEL_ENV: 'preview',
    VERCEL_GIT_COMMIT_REF: 'codex/fase3-lembretes',
    VITE_SUPABASE_URL: 'https://ctcsolobseerqnddahun.supabase.co',
    VITE_SUPABASE_ANON_KEY: 'sb_publishable_homologation_test_key',
    VITE_REMINDERS_PRODUCTION_ENABLED: 'true',
    VITE_REMINDER_VAPID_PUBLIC_KEY: 'public-vapid-key',
  })
  assert.equal(preview.isReminderProductionEnabled, false)
  assert.equal(preview.env.VITE_REMINDERS_PRODUCTION_ENABLED, 'false')
})

test('production reminder host and notification icon require the production flag', async () => {
  const source = readFileSync(
    new URL('../public/patient-reminders-sw.js', import.meta.url),
    'utf8',
  )
  const disabled = createReminderServiceWorker(source, false)
  const enabled = createReminderServiceWorker(source, true)
  assert.match(disabled, /productionHostEnabled =\s*'false' === 'true'/)
  assert.match(enabled, /productionHostEnabled =\s*'true' === 'true'/)

  async function pushIcon(productionEnabled) {
    const listeners = {}
    let notification
    vm.runInNewContext(
      createReminderServiceWorker(source, productionEnabled),
      {
        self: {
          location: {
            hostname: productionEnabled ? 'endoplus.vercel.app' : 'localhost',
            origin: productionEnabled
              ? 'https://endoplus.vercel.app'
              : 'http://localhost',
          },
          registration: {
            showNotification(_title, options) {
              notification = options
              return Promise.resolve()
            },
          },
          addEventListener(event, listener) {
            listeners[event] = listener
          },
        },
        URL,
      },
    )
    let result
    listeners.push({
      waitUntil(promise) {
        result = promise
      },
    })
    await result
    return notification
  }

  assert.equal((await pushIcon(false)).icon, '/icons/endo-preview-192.png')
  assert.equal((await pushIcon(true)).icon, '/icons/endo-192.png')
  assert.throws(
    () => createReminderServiceWorker('const worker = true', false),
    /production marker is missing/,
  )
})

test('worker handles only same-origin navigations, stores nothing and cannot send push', async () => {
  const source = readFileSync(
    new URL('../public/phase3-sw.js', import.meta.url),
    'utf8',
  )
  const listeners = {},
    calls = []
  vm.runInNewContext(source, {
    self: {
      location: { hostname: 'localhost', origin: 'http://localhost' },
      addEventListener: (event, work) => {
        listeners[event] = work
      },
    },
    URL,
    Response,
    fetch: async (request, options) => {
      assert.equal(options.cache, 'no-store')
      calls.push(request.url)
      throw new Error('offline')
    },
  })
  assert.deepEqual(Object.keys(listeners).sort(), ['fetch', 'install'])
  assert.doesNotMatch(
    source,
    /caches\.|indexedDB|showNotification|pushManager|skipWaiting|importScripts/,
  )
  for (const request of [
    {
      url: 'https://trlwhngxqfgksiponpzk.supabase.co/rest/v1/profiles',
      method: 'GET',
      mode: 'cors',
    },
    { url: 'http://localhost/api/private', method: 'GET', mode: 'navigate' },
    { url: 'http://localhost/registro', method: 'POST', mode: 'navigate' },
    { url: 'http://localhost/private.json', method: 'GET', mode: 'cors' },
  ])
    listeners.fetch({
      request,
      respondWith() {
        assert.fail('API or data intercepted')
      },
    })
  assert.equal(calls.length, 0)
  let response
  listeners.fetch({
    request: {
      url: 'http://localhost/lembretes',
      method: 'GET',
      mode: 'navigate',
    },
    respondWith(value) {
      response = value
    },
  })
  const result = await response
  assert.equal(result.status, 503)
  assert.equal(result.headers.get('Cache-Control'), 'no-store')
  assert.match(await result.text(), /Nenhum registro de saúde/)
  const denied = {}
  vm.runInNewContext(source, {
    self: {
      location: {
        hostname: 'endoplus.vercel.app',
        origin: 'https://endoplus.vercel.app',
      },
      addEventListener: (event, work) => {
        denied[event] = work
      },
    },
    URL,
    Response,
    fetch() {
      assert.fail('Official host intercepted')
    },
  })
  let installing
  denied.install({
    waitUntil(value) {
      installing = value
    },
  })
  await assert.rejects(installing, /Preview origin required/)
})
test('preview package has no credentials and contains valid, deterministic PWA assets', () => {
  const { files } = collectPhase3Files(root)
  const config = JSON.parse(
    files.find((file) => file.file === 'vercel.json').data,
  )
  assert.equal(config.buildCommand, 'pnpm build')
  assert.ok(config.buildCommand.length <= 256)
  const packageConfig = JSON.parse(
    files.find((file) => file.file === 'package.json').data,
  )
  assert.match(packageConfig.scripts.build, /VITE_PHASE3_PREVIEW_ENABLED=true/)
  assert.match(
    packageConfig.scripts.build,
    /VITE_SUPABASE_URL= VITE_SUPABASE_ANON_KEY= /,
  )
  assert.match(
    packageConfig.scripts.build,
    /VITE_CLINICAL_INTEGRATION_ENABLED=false/,
  )
  assert.equal(config.redirects.length, 4)
  assert.ok(
    !files.some((file) =>
      /\.env|\.local|^tests\/|^supabase\/|bianca/.test(file.file),
    ),
  )
  const manifest = JSON.parse(
    files.find((file) => file.file === 'public/manifest.webmanifest').data,
  )
  assert.equal(manifest.start_url, '/instalar')
  assert.equal(manifest.display, 'standalone')
  for (const size of [180, 192, 512]) {
    const file = files.find(
      (row) => row.file === `public/icons/endo-preview-${size}.png`,
    )
    assert.equal(file.encoding, 'base64')
    const png = Buffer.from(file.data, 'base64')
    assert.equal(png.readUInt32BE(16), size)
    assert.equal(png.readUInt32BE(20), size)
  }
})
