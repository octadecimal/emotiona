import type { Page, Response } from '@playwright/test';
import { SceneBody } from '../response.ts';

// "Saved" shows as soon as the write returns. The page then hears about the new
// revision and reads the scene again, with "Generate variant" off until that's
// done. A click that lands just as the read starts is lost, so wait for the read.
export async function saveAndReread(page: Page, save: () => Promise<unknown>) {
  const revision = async (response: Response) => SceneBody.parse(await response.json()).scene.revisionId;
  const write = page.waitForResponse(r => r.request().method() === 'POST' && r.ok()
    && /\/(scene\/commands|candidates\/apply)$/.test(r.url()));
  const read = page.waitForResponse(async r => r.request().method() === 'GET' && r.ok() && r.url().endsWith('/scene')
    && SceneBody.safeParse(await r.json()).data?.scene.revisionId === await revision(await write));
  await Promise.all([write, read, save()]);
}
