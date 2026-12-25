export const DEMO_STORAGE_KEY: string;
export const PERSONAL_KEY: string;
export function importOpening(storage: Storage, raw: string): void;
export function createDemoApi(storage: Pick<Storage, "getItem" | "setItem">, personal?: boolean): {
  request(
    path: string,
    body?: unknown,
    method?: string,
    key?: string,
    version?: number,
  ): Promise<any>;
  proof(projectId: string, batch: string): string;
  constructionPhoto(projectId: string, id: string): string;
  reset(): void;
};
