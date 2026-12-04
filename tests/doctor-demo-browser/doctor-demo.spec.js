import { test, expect } from '@playwright/test'

test('professional demo shows synthetic patients and keeps every request local', async ({ page, baseURL }) => {
  const outsideRequests = []
  page.on('request', (request) => {
    if (new URL(request.url()).origin !== baseURL)
      outsideRequests.push(request.url())
  })
  await page.route('**/*', (route) => {
    if (new URL(route.request().url()).origin !== baseURL)
      return route.abort()
    return route.continue()
  })

  await page.goto('/login?acesso=profissional')
  await page.getByRole('button', { name: 'Explorar demonstração profissional' }).click()
  await expect(page).toHaveURL(/\/profissional$/)
  await expect(page.getByText('Demonstração profissional · pacientes fictícios')).toBeVisible()
  await expect(page.getByText('Demonstração profissional · pacientes fictícios')).toHaveCount(1)
  await expect(page.getByRole('heading', { name: 'Ambiente de demonstração' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Atualizar pacientes' })).toHaveCount(0)
  await expect(page.getByText(/prontuário/i)).toHaveCount(0)
  for (const name of ['Ana Exemplo', 'Bruno Exemplo', 'Carla Exemplo'])
    await expect(page.getByRole('heading', { name, exact: true })).toBeVisible()
  await expect(page.getByLabel('Meu código profissional')).toHaveCount(0)

  await page.getByRole('link', { name: 'Ver evolução' }).nth(2).click()
  await expect(page.getByRole('heading', { name: 'Carla Exemplo' })).toBeVisible()
  await expect(page.getByText('Não definida', { exact: true })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Sono registrado' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Movimento registrado' })).toBeVisible()
  await expect(page.getByText('420 sleep', { exact: true })).toHaveCount(0)
  await expect(page.getByText('7 h', { exact: true })).toBeVisible()
  await expect(page.getByText('Sem registro', { exact: true })).toHaveCount(0)
  await expect(page.getByRole('heading', { name: 'Peso registrado' })).toHaveCount(0)
  await page.getByRole('link', { name: 'Voltar aos meus pacientes' }).click()

  await page.reload()
  await expect(page.getByRole('heading', { name: 'Ana Exemplo', exact: true })).toBeVisible()

  await page.getByRole('link', { name: 'Ver evolução' }).first().click()
  await expect(page.getByRole('heading', { name: 'Ana Exemplo' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Atualizar evolução' })).toHaveCount(0)
  await expect(page.getByText(/prontuário/i)).toHaveCount(0)
  await page.getByRole('link', { name: 'Abrir calculadoras profissionais' }).click()
  await expect(page.getByRole('heading', { name: 'FIB-4', exact: true })).toBeVisible()
  await expect(page.getByText(/prontuário/i)).toHaveCount(0)
  await expect(page.getByText('não pode ser salvo nem compartilhado')).toBeVisible()
  await page.getByLabel('AST (U/L)').fill('35')
  await page.getByLabel('ALT (U/L)').fill('32')
  await page.getByLabel('Plaquetas (10⁹/L)').fill('250')
  await page.getByRole('button', { name: 'Calcular FIB-4' }).click()
  await expect(page.getByText('Resultado da triagem')).toBeVisible()
  await expect(
    page.getByText('Resultado de triagem; interpretar no contexto clínico.'),
  ).toBeVisible()
  await expect(page.getByText(/Converse com seu médico/)).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Salvar no histórico profissional' })).toHaveCount(0)

  await page.goto('/profissional/pacientes/1a000001-0000-4000-8000-000000000001/cuidados')
  await expect(page.getByText('Os módulos clínicos não estão disponíveis na demonstração profissional.')).toBeVisible()

  await page.goto('/home')
  await expect(page).toHaveURL(/\/profissional$/)
  await page.getByRole('button', { name: 'Encerrar demonstração' }).click()
  await expect(page).toHaveURL(/\/login\?acesso=profissional$/)
  expect(await page.evaluate(() => sessionStorage.getItem('endo-doctor-demo-v1'))).toBeNull()
  expect(outsideRequests).toEqual([])
})
