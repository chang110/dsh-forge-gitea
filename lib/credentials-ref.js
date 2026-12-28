/** POSIX environment-variable name check mirroring the credentials seam reference grammar. */
export function isCredentialRefName(value) {
  if (typeof value !== 'string' || value.length === 0) return false;
  const first = value.charCodeAt(0);
  const firstIsLetter = (first >= 65 && first <= 90) || (first >= 97 && first <= 122) || first === 95;
  if (!firstIsLetter) return false;
  for (let index = 1; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    const letter = (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
    const digit = code >= 48 && code <= 57;
    if (!letter && !digit && code !== 95) return false;
  }
  return true;
}
