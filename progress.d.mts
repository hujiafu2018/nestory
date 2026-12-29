export const labels: Record<string, string>;
export const stages: string[];
export function actions(item?: {
  selected: string;
  progress?: string | null;
}): { to: string; title: string; undo?: boolean }[];

export function purchaseStage(item: {selected: string; progress?: string | null}, hasOffers: boolean): string;
