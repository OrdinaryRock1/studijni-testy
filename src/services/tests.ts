/** Správa uložených testů: nahrání ze ZIPu, nahrazení, export a smazání. */
import type { ContentStore } from '../data/db/content';
import type { Repository } from '../data/db/repository';
import { readZip, testFolder, writeZip } from '../data/zip/zip';
import type { DraftStore } from '../data/db/drafts';
import { lockedTests } from '../domain/attempt';
import { buildTestFiles, type Draft } from '../domain/draft';
import { formatMegabytes, LIMITS } from '../domain/limits';
import { packageFiles, validatePackage, type PackageResult } from '../domain/testPackage';
import { attemptLockName, withFreeLocks, type LockApi, type OnWait } from './locks';

export interface TestServices {
  content: ContentStore;
  repository: Repository;
  locks: LockApi | null;
  now: () => number;
  download: (fileName: string, data: string | Uint8Array, type?: string) => void;
}

/** Ověří celý ZIP; nic neukládá. */
export async function readTestZip(file: Blob): Promise<PackageResult> {
  if (file.size > LIMITS.zipBytes)
    return { ok: false, errors: [`ZIP je větší než ${formatMegabytes(LIMITS.zipBytes)}.`] };
  const zip = readZip(new Uint8Array(await file.arrayBuffer()));
  if (!zip.ok) return zip;
  const folder = testFolder(zip.files);
  return folder.ok ? validatePackage(folder.files) : folder;
}

/** Id rozpracovaného pokusu s otázkami z testu, nebo `null`. */
export async function runningAttempt(
  { repository, now }: Pick<TestServices, 'repository' | 'now'>,
  testId: string,
): Promise<string | null> {
  const { attempts } = await repository.listAttempts();
  return lockedTests(attempts, now()).get(testId) ?? null;
}

/** Změní obsah testu, jen když jeho rozpracovaný pokus není otevřený v jiné záložce. */
export async function changeTest(
  services: Pick<TestServices, 'repository' | 'locks' | 'now'>,
  testId: string,
  job: () => Promise<void>,
  onWait?: OnWait,
): Promise<void> {
  const running = await runningAttempt(services, testId);
  const names = running ? [attemptLockName(running)] : [];
  if (!(await withFreeLocks(services.locks, names, job, onWait)))
    throw new Error('Pokus tohoto testu je otevřený v jiné záložce. Zavřete ji a zkuste to znovu.');
}

export async function exportTest(services: TestServices, testId: string): Promise<string> {
  // ZIP obsahuje klíč; během pokusu by tak byl po ruce.
  if (await runningAttempt(services, testId))
    throw new Error(
      'Test má rozpracovaný pokus. ZIP obsahuje správné odpovědi, proto ho stáhnete až po odevzdání nebo zahození pokusu.',
    );
  const pkg = await services.content.loadPackage(testId);
  if (!pkg) throw new Error('Test v prohlížeči není.');
  const fileName = `${testId}.zip`;
  services.download(fileName, writeZip(packageFiles(pkg)), 'application/zip');
  return fileName;
}

/** Z rozepsaného testu udělá test. Projde stejnou kontrolou jako ZIP; při chybě koncept zůstane. */
export async function publishDraft(
  services: { content: ContentStore; drafts: DraftStore; now: () => number },
  draft: Draft,
): Promise<string> {
  const images = await services.drafts.loadImages(draft.id);
  const result = await validatePackage(await buildTestFiles(draft, images, services.now()));
  if (!result.ok) throw new Error(result.errors.join(' '));
  await services.content.saveTest(result.package, services.now(), draft.id);
  return result.package.test.id;
}
