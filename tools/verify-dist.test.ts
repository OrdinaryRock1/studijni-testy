// @vitest-environment node
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { verifyDist } from './verify-dist';

let dist: string;
beforeEach(async () => {
  dist = await mkdtemp(join(tmpdir(), 'verify-dist-'));
});
afterEach(() => rm(dist, { recursive: true, force: true }));

async function put(path: string, content = 'x') {
  await mkdir(dirname(join(dist, path)), { recursive: true });
  await writeFile(join(dist, path), content);
}

it('běžný web projde, i když kód zmiňuje názvy souborů', async () => {
  await put('index.html', '<!doctype html>');
  await put('assets/index.js', 'const files = ["test.json", "answer-key.json", "osp-ukazka"]');
  await put('favicon.svg', '<svg/>');
  expect(await verifyDist(dist)).toEqual([]);
});

it.each([
  ['tests/osp-ukazka/questions/q-01.png', 'x'],
  ['osp-cokoli.txt', 'x'],
  ['zadani.PDF', 'x'],
  ['balik.zip', 'x'],
  ['tests/a/answer-key.json', '{}'],
  ['answer-key.zaloha.json', '{}'],
  ['tests/a/test.json', '{}'],
  ['assets/obrazek.png', '%PDF-1.7'],
  ['assets/data.bin', 'PK\u0003\u0004'],
  ['data.json', '{"testContentVersion":"v","answers":{}}'],
  ['seznam.json', '{"id": "osp-ukazka"}'],
])('odmítne %s', async (path, content) => {
  await put('index.html');
  await put(path, content);
  expect(await verifyDist(dist)).not.toEqual([]);
});
