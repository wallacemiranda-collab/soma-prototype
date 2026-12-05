import test from 'node:test'
import assert from 'node:assert/strict'
import {
  isPasswordPolicyError,
  meetsPasswordRequirements,
  PASSWORD_REQUIREMENTS_MESSAGE,
} from '../src/lib/passwordRequirements.js'

test('password requirements match the configured ASCII character groups', () => {
  assert.equal(meetsPasswordRequirements('Aa1!bcde'), true)
  assert.equal(meetsPasswordRequirements('Aa1çbcde'), false)
  assert.equal(meetsPasswordRequirements('Áa1bcde!'), false)
  assert.equal(meetsPasswordRequirements('Aa1😀bcde'), false)
})

test('every symbol documented by Supabase is accepted', () => {
  const symbols = [
    ...'!@#$%^&*()_+-=[]{};',
    "'",
    '\\',
    ':',
    '"',
    ...'|<>?,./`~',
  ]

  for (const symbol of symbols) {
    assert.equal(meetsPasswordRequirements(`Aa1bcde${symbol}`), true, symbol)
  }
})

test('password minimum length counts Unicode code points', () => {
  assert.equal(meetsPasswordRequirements('😀😀😀Aa1!'), false)
  assert.equal(meetsPasswordRequirements('😀😀😀😀Aa1!'), true)
})

test('password feedback matches the configured requirements', () => {
  assert.equal(
    PASSWORD_REQUIREMENTS_MESSAGE,
    'Pelo menos 8 caracteres, com letra maiúscula, letra minúscula, número e símbolo (por exemplo: ! @ # $).',
  )
})

test('only password-policy Auth errors get the password guidance', () => {
  assert.equal(isPasswordPolicyError({ code: 'weak_password' }), true)
  assert.equal(
    isPasswordPolicyError({
      status: 422,
      message: 'Password should contain at least one symbol.',
    }),
    true,
  )
  assert.equal(
    isPasswordPolicyError({ status: 422, message: 'Email already exists.' }),
    false,
  )
  assert.equal(
    isPasswordPolicyError({ status: 400, code: 'invalid_credentials' }),
    false,
  )
})
