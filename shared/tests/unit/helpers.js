/**
 * Parse with a schema and return its issues as `"path:code"` strings, e.g. `"email:EMAIL_INVALID"`.
 * Returns an empty array when parsing succeeds.
 * @param {import('zod').ZodType} schema
 * @param {unknown} input
 */
export function issuesOf(schema, input) {
  const result = schema.safeParse(input);
  if (result.success) return [];
  return result.error.issues.map((issue) => `${issue.path.join('.')}:${issue.message}`);
}

/**
 * Parse and return data, failing the test with the issue list if parsing fails.
 * @param {import('zod').ZodType} schema
 * @param {unknown} input
 */
export function parseOk(schema, input) {
  const result = schema.safeParse(input);
  if (!result.success) {
    throw new Error(`Expected success, got: ${JSON.stringify(result.error.issues)}`);
  }
  return result.data;
}
