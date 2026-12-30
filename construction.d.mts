export type StageStatus =
  | "planned"
  | "active"
  | "paused"
  | "inspection"
  | "completed"
  | "cancelled"
  | "na";
export const stageStatuses: Record<StageStatus, string>;
export const MAX_LOG_PHOTOS: number;
export const MAX_CONSTRUCTION_PHOTO_BYTES: number;
export type Stage = {
  id: string;
  name: string;
  space: string | null;
  start: string | null;
  end: string | null;
  order: number;
  owner: string;
  note: string;
  required: boolean;
  status: StageStatus;
  progress: number | null;
  actualStart: string | null;
  actualEnd: string | null;
};
export type CheckItem = {
  id: string;
  name: string;
  basis: string;
  required: boolean;
  result: "pending" | "pass" | "fail" | "na";
  note: string;
};
export type Inspection = {
  id: string;
  stage: string;
  name: string;
  day: string;
  owner: string;
  items: CheckItem[];
  submitted: boolean;
  photo: string | null;
};
export type Issue = {
  id: string;
  stage: string;
  inspection: string | null;
  log: string | null;
  item: string | null;
  description: string;
  status: "open" | "review" | "closed";
  history: {
    id: string;
    action: string;
    day: string;
    note: string;
    photo: string | null;
    result?: string;
  }[];
};
export type ConstructionState = {
  stages: Stage[];
  logs: {
    id: string;
    stage: string;
    day: string;
    content: string;
    space: string | null;
    photo: string | null;
    photos?: string[];
    progress: number | null;
  }[];
  inspections: Inspection[];
  issues: Issue[];
};
export function emptyConstruction(): ConstructionState;
export function inspectionStatus(
  c: ConstructionState,
  i: Inspection,
): "draft" | "partial" | "failed" | "passed";
export function constructionSummary(c: ConstructionState): {
  total: number;
  completed: number;
  progress: number | null;
  issues: number;
  inspections: number;
};
