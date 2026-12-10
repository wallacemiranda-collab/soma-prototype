const syntheticPatientEmail =
  /^endo-[0-9a-f]{16}-(patient|otherpatient)@example\.invalid$/i

export function canManagePatientReminders({
  homologationEnabled,
  productionEnabled,
  isDemo = false,
  user,
}) {
  if (isDemo) return false
  if (typeof user?.id !== 'string' || !user.id) return false
  if (homologationEnabled) {
    return (
      typeof user.email === 'string' &&
      syntheticPatientEmail.test(user.email.trim())
    )
  }
  return productionEnabled === true
}
