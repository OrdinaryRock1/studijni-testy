import type { z } from 'zod';

export type ParseResult<T> = { ok: true; data: T } | { ok: false; errors: string[] };

const MAX_ERRORS = 15;

export function formatIssues(error: z.ZodError): string[] {
  const lines = error.issues.slice(0, MAX_ERRORS).map((issue) => {
    const path = issue.path.length ? issue.path.join('.') : '(kořen)';
    return `${path}: ${issue.message}`;
  });
  if (error.issues.length > MAX_ERRORS) {
    lines.push(`… a dalších ${error.issues.length - MAX_ERRORS} chyb.`);
  }
  return lines;
}

/**
 * Zkontroluje `schemaVersion` dřív než zbytek schématu, aby neznámá verze dostala
 * srozumitelné hlášení a nikdy se nezpracovala tiše.
 */
export function parseVersioned<S extends z.ZodType>(
  schema: S,
  raw: unknown,
  supportedVersion: number,
  label: string,
): ParseResult<z.output<S>> {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return { ok: false, errors: [`${label}: očekáván objekt.`] };
  }
  const version = (raw as Record<string, unknown>).schemaVersion;
  if (version !== supportedVersion) {
    return {
      ok: false,
      errors: [
        `${label}: nepodporovaná verze schématu (${JSON.stringify(version)}); aplikace podporuje verzi ${supportedVersion}.`,
      ],
    };
  }
  const result = schema.safeParse(raw);
  if (!result.success) return { ok: false, errors: formatIssues(result.error) };
  return { ok: true, data: result.data };
}
