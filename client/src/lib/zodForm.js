/**
 * Validate `values` with a Zod schema and put each issue on its form field. Returns the
 * parsed data, or null when invalid.
 * @param {import('zod').ZodType} schema
 * @param {unknown} values
 * @param {(name: string, error: { type: string, message: string }) => void} setError
 */
export function parseInto(schema, values, setError) {
  const result = schema.safeParse(values);
  if (result.success) return result.data;
  for (const issue of result.error.issues) {
    setError(issue.path.join('.') || 'root', { type: 'validation', message: issue.message });
  }
  return null;
}
