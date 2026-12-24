/** Control characters, and those that hide text or change its direction to imitate another one. */
export const INVISIBLE =
  /[\p{Cc}\p{Zl}\p{Zp}\u00AD\u034F\u061C\u115F\u1160\u17B4\u17B5\u180E\u200B-\u200F\u202A-\u202E\u2060-\u206F\u2800\u3164\uFEFF\uFFA0]/u

/** One line, without extra spaces. */
export function toPlainText(value: string): string {
  return value.normalize("NFC").replace(/\s+/g, " ").trim()
}

/** Why the text is not valid, or null. It counts characters as people and PostgreSQL do. */
export function findTextProblem(
  text: string,
  { min, max }: { readonly min: number; readonly max: number }
): string | null {
  const { length } = [...text]
  if (length < min || length > max) return `Use ${min} to ${max} characters`
  return INVISIBLE.test(text) ? "Remove the invisible characters" : null
}
