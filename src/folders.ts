import { stat } from 'node:fs/promises';

/** The first one that exists. */
export async function firstFolder(folders: (string | undefined)[]): Promise<string | undefined> {
  for (const folder of folders) {
    if (folder && (await stat(folder).then((s) => s.isDirectory(), () => false))) return folder;
  }
  return undefined;
}
