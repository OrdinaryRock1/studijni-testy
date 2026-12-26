import { z } from 'zod';
import { THEME_PREFERENCES, type ThemePreference } from '../lib/theme';

export const SETTINGS_SCHEMA_VERSION = 1;
export const settingsSchema = z.strictObject({
  key: z.literal('app'),
  schemaVersion: z.literal(SETTINGS_SCHEMA_VERSION),
  theme: z.enum(THEME_PREFERENCES as [ThemePreference, ...ThemePreference[]]),
  updatedAt: z.number().int().nonnegative(),
});
export type AppSettings = z.output<typeof settingsSchema>;

/**
 * Kdy naposledy vznikla záloha a které odevzdané pokusy v ní byly. Je to druhý záznam ve store
 * `settings`; do zálohy samotné nepatří.
 */
export const backupMarkerSchema = z.strictObject({
  key: z.literal('backup'),
  schemaVersion: z.literal(1),
  exportedAt: z.number().int().nonnegative(),
  attemptIds: z.array(z.string().min(1).max(100)),
});
export type BackupMarker = z.output<typeof backupMarkerSchema>;
