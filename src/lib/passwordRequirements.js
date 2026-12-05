export const PASSWORD_REQUIREMENTS_MESSAGE =
  'Pelo menos 8 caracteres, com letra maiúscula, letra minúscula, número e símbolo (por exemplo: ! @ # $).'

const PASSWORD_SYMBOLS = new Set([
  ...'!@#$%^&*()_+-=[]{};',
  "'",
  '\\',
  ':',
  '"',
  ...'|<>?,./`~',
])

export function meetsPasswordRequirements(password) {
  const characters = [...String(password ?? '')]

  return (
    characters.length >= 8 &&
    /[a-z]/.test(password) &&
    /[A-Z]/.test(password) &&
    /[0-9]/.test(password) &&
    characters.some((character) => PASSWORD_SYMBOLS.has(character))
  )
}

export function isPasswordPolicyError(error) {
  const code = String(error?.code ?? error?.errorCode ?? '').toLowerCase()
  const status = Number(error?.status ?? error?.statusCode)
  const message = String(error?.message ?? '')

  return (
    code === 'weak_password' ||
    (status === 422 && /\bpassword\b/i.test(message))
  )
}
