export type DetailType = "purchase" | "expense" | "flow" | "stage";
export type PageRoute = { path: string; page: number; tab?: string; projectId?: string; detailId?: string; detailType?: DetailType; basePath?: string };
export const pages: PageRoute[];
export const redirects: Record<string, string>;
export const detailRoutes: string[];
export function detailPath(type: DetailType, projectId: string, detailId: string, tab?: string): string;
export function isPagePath(path: string): boolean;
export function routeView(path: string): PageRoute;
export function routePath(page: number, tab?: string): string;
