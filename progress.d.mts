export const labels: Record<string, string>;
export const stages: string[];
export function isPriced(total: unknown): boolean;
export const priceRequired: string;
export function actions(item?: {
  selected: string;
  progress?: string | null;
}, total?: number | null): { to: string; title: string; undo?: boolean }[];

export function purchaseStage(item: {selected: string; progress?: string | null; price_pending?: number}, offers: {id: string; total: number | null}[]): string;
