/** Public operator details, supplied by the operator rather than inferred from a GitHub profile. */
export function privacyDetails(env: Record<string, string | undefined> = process.env) {
  const operator = env.CODEDNA_OPERATOR_NAME?.trim();
  const country = env.CODEDNA_OPERATOR_COUNTRY?.trim();
  const suppliedEmail = env.CODEDNA_PRIVACY_EMAIL?.trim();
  const email = suppliedEmail && /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(suppliedEmail) ? suppliedEmail : undefined;
  return { operator, country, email, ready: !!(operator && country && email) };
}
