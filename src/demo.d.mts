export const DEMO_STORAGE_KEY: string;
export const PERSONAL_KEY: string;
export function importOpening(storage: Storage, raw: string): void;
export function createDemoApi(
  storage: Pick<Storage, "getItem" | "setItem">,
  personal?: boolean,
): {
  request(
    path: string,
    body?: unknown,
    method?: string,
    key?: string,
    version?: number,
  ): Promise<any>;
  document(projectId: string, id: string): string;
  proof(projectId: string, batch: string): string;
  constructionPhoto(projectId: string, id: string): string;
  reset(): void;
};
export function makeBackup(storage: Storage): Promise<string>;
export function previewBackup(
  storage: Storage,
  text: string,
): Promise<{ summary: string; overwrite: boolean; restore: () => void }>;
