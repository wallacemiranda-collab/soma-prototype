const syntheticPatientEmail =
  /^endo-[0-9a-f]{16}-(patient|otherpatient)@example\.invalid$/i

export function canManagePatientReminders({ homologationEnabled, user }) {
  return Boolean(
    homologationEnabled &&
      typeof user?.email === 'string' &&
      syntheticPatientEmail.test(user.email.trim()),
  )
}
