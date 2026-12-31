<script setup lang="ts">
import LogPhotos from "./LogPhotos.vue";
import DetailBack from "./DetailBack.vue";
import { useDraft } from "./useDraft";
import { uuid } from "./uuid.mjs";
import { computed, ref, nextTick, watch } from "vue";
import {
  Plus,
  ChevronRight,
  X,
  Camera,
  ClipboardCheck,
  Check,
  ChevronDown,
  ChevronLeft,
  Ellipsis,
  Minus,
  Pause,
  SlidersHorizontal,
  TriangleAlert,
} from "lucide-vue-next";
import {
  constructionSummary,
  inspectionStatus,
  MAX_LOG_PHOTOS,
  MAX_CONSTRUCTION_PHOTO_BYTES,
  type ConstructionState,
  type Stage,
  type StageStatus,
  type Inspection,
  type Issue,
  type CheckItem,
} from "../construction.mjs";
import {
  statuses,
  closed,
  today,
  overdue,
  dates,
  groupStages,
  stageActivity,
  inspectionSummary,
  latestDay,
} from "./constructionView";
const props = defineProps<{
  readonly?: boolean;
  c: ConstructionState;
  spaces: { id: string; name: string }[];
  revision: number;
  initialTab?: string;
  navigateTab?: (tab: string) => Promise<boolean>;
  stageId?: string;
  detailMatches?: boolean;
  navigateStage: (id: string, tab: string) => Promise<boolean>;
  send: (
    path: string,
    body: unknown,
    key: string,
    rev: number,
  ) => Promise<string>;
  photoUrl: (id: string) => string | undefined;
  viewPhoto: (id: string) => void;
}>();
const emit = defineEmits<{ editing: [value: boolean]; refresh: [] }>();
const labels = {
  draft: "待检查",
  partial: "待补验",
  failed: "待整改 / 复验",
  passed: "已通过",
};
const issueLabels = { open: "待整改", review: "待复验", closed: "已关闭" };
const resultLabels = {
  pending: "待检查",
  pass: "通过",
  fail: "不通过",
  na: "不适用",
};
const tabs = ["阶段", "验收", "整改"];
const tab = ref(props.initialTab || "阶段");
const selected = computed(() => props.stageId || "");
const stage = computed(() =>
  props.detailMatches !== false ? props.c.stages.find((s) => s.id === selected.value) : undefined,
);
const summary = computed(() => constructionSummary(props.c));
const activity = computed(() => stageActivity(props.c));
const ordered = computed(() =>
  [...props.c.stages].sort((a, b) => a.order - b.order),
);
const active = computed(() =>
  ordered.value.filter((s) => s.status === "active"),
);
const filter = ref(""),
  spaceFilter = ref(""),
  ownerFilter = ref("");
const filtered = computed(
  () => !!(filter.value || spaceFilter.value || ownerFilter.value),
);
const owners = computed(() => [
  ...new Set(ordered.value.map((s) => s.owner).filter(Boolean)),
]);
const groups = computed(() =>
  groupStages(
    ordered.value.filter(
      (s) =>
        (!filter.value || s.status === filter.value) &&
        (!spaceFilter.value || s.space === spaceFilter.value) &&
        (!ownerFilter.value || s.owner === ownerFilter.value),
    ),
    !filtered.value,
  ),
);
// Only store expanded group IDs for this browser tab. Storage may be disabled.
const groupKey = (id: string) => "nestory:construction:expanded:" + id;
const expanded = ref(
  new Set(
    props.c.stages
      .filter((s) => {
        try {
          return sessionStorage.getItem(groupKey(s.id)) === "1";
        } catch {
          return false;
        }
      })
      .map((s) => s.id),
  ),
);
function toggleGroup(id: string) {
  if (!expanded.value.delete(id)) expanded.value.add(id);
  try {
    if (expanded.value.has(id)) sessionStorage.setItem(groupKey(id), "1");
    else sessionStorage.removeItem(groupKey(id));
  } catch {
    /* Keep the current view usable without browser storage. */
  }
}
const filtersPanel = ref<HTMLDialogElement>();
function resetFilters() {
  filter.value = spaceFilter.value = ownerFilter.value = "";
}
const spaceName = (id: string | null) =>
  props.spaces.find((s) => s.id === id)?.name;
const getStage = (id: string) => props.c.stages.find((s) => s.id === id);
const canEdit = (id: string) => {
  const s = getStage(id);
  return !!s && !closed(s) && !props.readonly;
};
const stageInfo = (s: Stage) =>
  [
    spaceName(s.space),
    s.owner,
    s.status === "completed" && s.actualEnd
      ? dates(null, s.actualEnd, true)
      : dates(s.start, s.end),
  ]
    .filter(Boolean)
    .join(" · ");
const counts = computed(() =>
  stage.value
    ? activity.value.get(stage.value.id)!
    : { pending: summary.value.inspections, issues: summary.value.issues },
);
const tasks = computed(() => [
  {
    label: "未完成验收",
    value: summary.value.inspections,
    tab: "验收",
    filter: "pending",
  },
  {
    label: "待整改",
    value: props.c.issues.filter((i) => i.status === "open").length,
    tab: "整改",
    filter: "open",
  },
  {
    label: "待复验",
    value: props.c.issues.filter((i) => i.status === "review").length,
    tab: "整改",
    filter: "review",
  },
]);
const recordFilter = ref(tab.value === "阶段" ? "" : "pending");
const related = ref("");
const statusOf = (i: Inspection) => inspectionStatus(props.c, i);
const inspections = computed(() =>
  props.c.inspections
    .filter(
      (i) =>
        (!selected.value || i.stage === selected.value) &&
        (!recordFilter.value ||
          (recordFilter.value === "pending") === (statusOf(i) !== "passed")),
    )
    .reverse()
    .sort(
      (a, b) =>
        Number(statusOf(a) === "passed") - Number(statusOf(b) === "passed") ||
        b.day.localeCompare(a.day),
    ),
);
const issues = computed(() =>
  props.c.issues
    .filter(
      (i) =>
        (!selected.value || i.stage === selected.value) &&
        (!related.value || i.inspection === related.value) &&
        (!recordFilter.value ||
          (recordFilter.value === "pending"
            ? i.status !== "closed"
            : i.status === recordFilter.value)),
    )
    .reverse()
    .sort(
      (a, b) => Number(a.status === "closed") - Number(b.status === "closed"),
    ),
);
const logs = computed(() =>
  props.c.logs
    .filter((l) => l.stage === selected.value)
    .reverse()
    .sort((a, b) => b.day.localeCompare(a.day)),
);
const logById = computed(() => new Map(props.c.logs.map(log => [log.id, log])));
const issueByLog = computed(() => new Map(
  props.c.issues.filter(issue => issue.log).map(issue => [issue.log, issue]),
));
const logEntries = computed(() =>
  logs.value.map(log => ({ log, issue: issueByLog.value.get(log.id) })),
);
const photoPreview = ref<HTMLDialogElement>();
const previewImages = ref<(string | undefined)[]>([]);
const previewIndex = ref(0);
const previewFailed = ref(false);
const previewSource = computed(() => previewImages.value[previewIndex.value]);
async function previewPhotos(images: (string | undefined)[], index: number) {
  previewImages.value = images;
  previewIndex.value = index;
  previewFailed.value = false;
  await nextTick();
  photoPreview.value?.showModal();
}
function movePreview(step: number) {
  const next = previewIndex.value + step;
  if (next < 0 || next >= previewImages.value.length) return;
  previewIndex.value = next;
  previewFailed.value = false;
}
function clearPreview() {
  previewImages.value = [];
  previewIndex.value = 0;
  previewFailed.value = false;
}
const filterChoices = computed(() =>
  tab.value === "验收"
    ? { "": "全部", pending: "未完成", passed: "已通过" }
    : {
        "": "全部",
        pending: "未关闭",
        open: "待整改",
        review: "待复验",
        closed: "已关闭",
      },
);
const actionStage = ref("");
const target = computed(() => getStage(actionStage.value));
const menu = ref<HTMLDialogElement>();
const menuId = ref("");
const menuStage = computed(() => getStage(menuId.value));
function more(s: Stage) {
  menuId.value = s.id;
  menu.value?.showModal();
}
const blockers = computed(() => {
  const s = target.value;
  if (!s) return [];
  const a = activity.value.get(s.id)!;
  return [
    ...(s.required && !a.checks
      ? [{ tab: "验收", text: "必验阶段尚未通过验收" }]
      : []),
    ...(a.pending ? [{ tab: "验收", text: a.pending + " 项验收未完成" }] : []),
    ...(a.issues ? [{ tab: "整改", text: a.issues + " 项整改未关闭" }] : []),
  ];
});
const toolbar = ref<HTMLElement>();
let origin = { tab: "阶段", filter: "", related: "", scroll: 0 };
watch([() => props.initialTab, selected], ([t, id], [previousTab, previousId]) => {
  if (id && !previousId) origin = {
    tab: previousTab || "阶段", filter: recordFilter.value,
    related: related.value, scroll: window.scrollY,
  };
  tab.value = t || "阶段";
  if (!id && previousId && tab.value === origin.tab) {
    recordFilter.value = origin.filter;
    related.value = origin.related;
    void nextTick(() => window.scrollTo(0, origin.scroll));
  } else {
    recordFilter.value = tab.value === "阶段" ? "" : "pending";
    related.value = "";
    if (id !== previousId) void nextTick(() => window.scrollTo(0, 0));
  }
});
async function switchTab(t: string, filter = "", inspection = "") {
  if (props.initialTab !== t) {
    if (selected.value) {
      if (!(await props.navigateStage(selected.value, t))) return false;
    } else if (props.navigateTab && !(await props.navigateTab(t))) return false;
  }
  tab.value = t;
  recordFilter.value = filter;
  related.value = inspection;
  return true;
}
async function jump(t: string, filter = "", inspection = "") {
  if (!(await switchTab(t, filter, inspection))) return;
  await nextTick();
  toolbar.value?.scrollIntoView();
}
async function select(s: Stage, t = "阶段", filter = "") {
  if (!selected.value)
    origin = {
      tab: tab.value,
      filter: recordFilter.value,
      related: related.value,
      scroll: window.scrollY,
    };
  if (!(await props.navigateStage(s.id, t))) return;
  tab.value = t;
  recordFilter.value = filter;
  related.value = "";
  await nextTick();
  window.scrollTo(0, 0);
}
async function back() {
  if (!(await props.navigateStage("", origin.tab))) return;
  tab.value = origin.tab;
  recordFilter.value = origin.filter;
  related.value = origin.related;
  await nextTick();
  window.scrollTo(0, origin.scroll);
}
function resolveBlocker(t: string) {
  const s = target.value;
  if (!s) return;
  if (!discard()) return;
  select(s, t, "pending");
}
const mode = ref(""),
  err = ref(""),
  busy = ref(false),
  reading = ref(false),
  photo = ref(""),
  conflict = ref(false);
const logPhotos = ref<{ id: string; name: string; data: string }[]>([]);
const photoInput = ref<HTMLInputElement>();
const photoError = ref("");
const f = ref({
  name: "",
  space: "",
  start: "",
  end: "",
  order: 0,
  owner: "",
  note: "",
  required: true,
  status: "planned" as StageStatus,
  progress: "",
  actualStart: "",
  actualEnd: "",
  reason: "",
  day: today(),
  content: "",
  problem: "",
  id: "",
  result: "pass",
  items: [] as CheckItem[],
});
const actions: Record<string, string> = {
  新增阶段: "stage",
  编辑阶段: "stage",
  更新状态: "status",
  施工日志: "log",
  补充照片: "attach-log-photos",
  验收记录: "inspection",
  整改记录: "rectify",
  复验记录: "review",
};
let last = "",
  key = "",
  rev = 0,
  photoRead = 0;
const blankItem = (): CheckItem => ({
  id: uuid(),
  name: "",
  basis: "",
  required: true,
  result: "pending",
  note: "",
});
function open(m: string, i?: Inspection | Issue | ConstructionState["logs"][number], row = stage.value) {
  menu.value?.close();
  actionStage.value = i?.stage || row?.id || "";
  mode.value = m;
  err.value = "";
  conflict.value = false;
  photo.value = "";
  logPhotos.value = [];
  photoError.value = "";
  last = "";
  key = "";
  rev = props.revision;
  reading.value = false;
  ++photoRead;
  const s = target.value;
  f.value = {
    name: "",
    space: s?.space || "",
    start: "",
    end: "",
    order: Math.min(
      10000,
      Math.max(0, ...props.c.stages.map((x) => x.order)) + 10,
    ),
    owner: "",
    note: "",
    required: true,
    status: "planned",
    progress: "",
    actualStart: "",
    actualEnd: "",
    reason: "",
    day: today(),
    content: "",
    problem: "",
    id: "",
    result: "pass",
    items: [blankItem()],
  };
  if (m === "编辑阶段" && s)
    Object.assign(f.value, {
      name: s.name,
      space: s.space || "",
      start: s.start || "",
      end: s.end || "",
      order: s.order,
      owner: s.owner,
      note: s.note,
      required: s.required,
    });
  if (m === "更新状态" && s)
    Object.assign(f.value, {
      status: closed(s) ? "active" : s.status,
      progress: s.progress === null ? "" : String(s.progress),
      actualStart: s.actualStart || "",
      actualEnd: s.actualEnd || today(),
    });
  if (i) {
    f.value.id = i.id;
    if ("items" in i)
      Object.assign(f.value, {
        name: i.name,
        day: i.day,
        owner: i.owner,
        items: structuredClone(i.items.map((x) => ({ ...x }))),
      });
    else if ("content" in i)
      Object.assign(f.value, { day: i.day, content: i.content });
  }
  emit("editing", true);
}
const mayDiscard = useDraft(mode, () => [f.value, photo.value, logPhotos.value]);
function discard() {
  if (busy.value || !mayDiscard()) return false;
  close();
  return true;
}
const templates = [
  {
    title: "材料进场",
    items: [
      ["品牌、型号及规格与约定一致", "合同和选材清单"],
      ["核对数量及外观破损", "送货单与现场照片"],
      ["收齐合格证明和保修资料", "产品随附文件"],
    ],
  },
  {
    title: "隐蔽工程",
    items: [
      ["核对管线走向及点位", "确认版施工图"],
      ["留存专业人员检测记录", "施工方检测单"],
      ["封闭前留存全景和细节照片", "现场影像"],
    ],
  },
  {
    title: "安装与交付",
    items: [
      ["核对安装位置与尺寸", "确认版图纸及合同"],
      ["逐项核对使用功能与外观", "设备说明书及交付清单"],
      ["核对遗留问题及整改记录", "双方确认的整改清单"],
    ],
  },
];
function applyTemplate(event: Event) {
  const el = event.target as HTMLSelectElement,
    template = templates.find((x) => x.title === el.value);
  el.value = "";
  if (!template) return;
  const list = f.value.items;
  const added = template.items.filter(
    ([name]) => !list.some((x) => x.name === name),
  );
  const empty =
    list.length === 1 &&
    !list[0].name &&
    !list[0].note &&
    !list[0].basis &&
    list[0].result === "pending" &&
    list[0].required;
  if (list.length + added.length - Number(empty) > 80) {
    err.value = "检查项最多 80 项，请先移除部分内容";
    return;
  }
  if (empty) list.pop();
  for (const [name, basis] of added) list.push({ ...blankItem(), name, basis });
  if (!f.value.name) f.value.name = template.title + "验收";
  err.value = "";
}
function close() {
  if (busy.value) return;
  mode.value = "";
  ++photoRead;
  reading.value = false;
  photo.value = "";
  logPhotos.value = [];
  photoError.value = "";
  emit("editing", false);
  last = "";
  key = "";
}
function readLogPhoto(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const data = String(reader.result);
      const image = new Image();
      image.onload = () => resolve(data);
      image.onerror = () => reject(new Error("照片无法预览，请检查文件后重试"));
      image.src = data;
    };
    reader.onerror = () => reject(new Error("读取失败，请重试"));
    reader.readAsDataURL(file);
  });
}
async function addLogPhotos(e: Event) {
  const el = e.target as HTMLInputElement;
  const files = Array.from(el.files || []);
  el.value = "";
  if (!files.length || busy.value || reading.value) return;
  photoError.value = "";
  if (logPhotos.value.length + files.length > MAX_LOG_PHOTOS) {
    photoError.value = `最多添加 ${MAX_LOG_PHOTOS} 张照片，还可选择 ${MAX_LOG_PHOTOS - logPhotos.value.length} 张`;
    return;
  }
  if (files.some((file) => !["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > MAX_CONSTRUCTION_PHOTO_BYTES)) {
    photoError.value = "仅支持 PNG、JPEG、WebP，单张最大 4 MB";
    return;
  }
  const n = ++photoRead;
  reading.value = true;
  try {
    const added = [];
    for (const file of files) {
      const data = await readLogPhoto(file);
      if (n !== photoRead) return;
      added.push({ id: uuid(), name: file.name, data });
    }
    logPhotos.value.push(...added);
  } catch (e) {
    if (n === photoRead) photoError.value = (e as Error).message || "读取失败，请重试";
  } finally {
    if (n === photoRead) reading.value = false;
  }
}
function removeLogPhoto(index: number) {
  if (busy.value || reading.value) return;
  logPhotos.value.splice(index, 1);
  photoError.value = "";
}
function upload(e: Event) {
  const el = e.target as HTMLInputElement;
  const file = el.files?.[0];
  photo.value = "";
  err.value = "";
  const n = ++photoRead;
  reading.value = false;
  if (!file) return;
  if (
    !["image/jpeg", "image/png", "image/webp"].includes(file.type) ||
    file.size > MAX_CONSTRUCTION_PHOTO_BYTES
  ) {
    err.value = "仅支持 PNG、JPEG、WebP，最大 4 MB";
    el.value = "";
    return;
  }
  reading.value = true;
  const r = new FileReader();
  r.onload = () => {
    if (n === photoRead) photo.value = String(r.result);
  };
  r.onerror = () => {
    if (n === photoRead) err.value = "读取失败，请重试";
  };
  r.onloadend = () => {
    if (n === photoRead) reading.value = false;
  };
  r.readAsDataURL(file);
}
async function save(submit = false) {
  if (
    busy.value ||
    reading.value ||
    ((mode.value === "施工日志" || mode.value === "补充照片") && !!photoError.value) ||
    (mode.value === "补充照片" && !logPhotos.value.length) ||
    (mode.value === "更新状态" &&
      f.value.status === "completed" &&
      blockers.value.length)
  )
    return;
  if (
    submit &&
    !window.confirm(
      "提交后原始检查结果将保留，失败项会生成整改任务。确认提交？",
    )
  )
    return;
  busy.value = true;
  err.value = "";
  const v = f.value,
    action = submit ? "submit" : actions[mode.value];
  const isLogPhoto = action === "log" || action === "attach-log-photos";
  const body: Record<string, unknown> = action === "attach-log-photos" ? {
    action, id: v.id, stageId: actionStage.value,
    photos: logPhotos.value.map((item) => item.data),
  } : {
    ...v,
    action,
    stageId: mode.value === "新增阶段" ? null : actionStage.value || null,
    progress: v.progress === "" ? null : Number(v.progress),
    ...(action === "log"
      ? { photos: logPhotos.value.map((item) => item.data) }
      : { photo: photo.value || undefined }),
  };
  const sig = JSON.stringify(body);
  if (sig !== last) {
    last = sig;
    key = uuid();
  }
  try {
    await props.send(isLogPhoto && logPhotos.value.length ? "construction/log-photos" : "construction", body, key, rev);
    busy.value = false;
    close();
  } catch (e) {
    err.value = (e as Error).message || "保存失败，请重试";
    conflict.value = err.value.includes("刷新核对");
  } finally {
    busy.value = false;
  }
}
function refresh() {
  emit("refresh");
}
function useLatest() {
  rev = props.revision;
  conflict.value = false;
  err.value = "";
}
const logPicker = ref<HTMLDialogElement>();
const logChoices = computed(() =>
  active.value.length ? active.value : ordered.value.filter((s) => !closed(s)),
);
defineExpose({
  record() {
    if (props.readonly) return;
    const choices = logChoices.value;
    if (choices.length === 1) open("施工日志", undefined, choices[0]);
    else logPicker.value?.showModal();
  },
});
</script>
<template>
  <div class="construction-page">
  <DetailBack v-if="selected" :label="'返回' + origin.tab" @back="back" />
  <section v-if="selected && !stage" class="card construction">
    <p>该施工阶段不存在或当前项目无权访问。</p>
  </section>
  <section v-else class="card construction">
    <template v-if="!stage">
      <div class="row">
        <h2>施工进度</h2>
        <button v-if="!readonly" @click="open('新增阶段')">
          <Plus />新增阶段
        </button>
      </div>
      <div class="overview">
        <div class="progress-overview">
          <div class="row">
            <span
              ><strong>{{ summary.completed }}</strong> /
              {{ summary.total }} 个阶段已完成</span
            >
            <span
              >总体进度
              <b>{{
                summary.progress === null
                  ? summary.total
                    ? "待补全"
                    : "—"
                  : summary.progress + "%"
              }}</b></span
            >
          </div>
          <div
            v-if="summary.total"
            class="meter"
            role="progressbar"
            aria-label="阶段完成比例"
            :aria-valuenow="summary.completed"
            :aria-valuemax="summary.total"
          >
            <i
              :style="{
                width: (summary.completed / summary.total) * 100 + '%',
              }"
            />
          </div>
          <div class="current" v-if="active.length">
            进行中
            <button v-for="s in active" :key="s.id" @click="select(s)">
              {{ s.name }}<ChevronRight />
            </button>
          </div>
        </div>
        <div class="tasks">
          <button
            v-for="t in tasks"
            :key="t.label"
            @click="jump(t.tab, t.filter)"
            :class="{
              attention: t.value,
              urgent: t.value && t.filter === 'open',
            }"
          >
            <strong>{{ t.value }}</strong>{{ t.label }}
          </button>
        </div>
      </div>
    </template>
    <template v-else>
      <div class="detail-head">
        <div class="row">
          <h2>{{ stage.name }}</h2>
          <span class="tag" :class="stage.status">{{
            statuses[stage.status]
          }}</span>
        </div>
        <div class="row">
          <span>{{ stage.required ? "必须验收" : "验收非必需" }}</span>
          <b>{{
            stage.progress === null ? "进度待填写" : stage.progress + "%"
          }}</b>
        </div>
        <div v-if="stage.progress !== null" class="meter">
          <i :style="{ width: stage.progress + '%' }" />
        </div>
        <div class="facts">
          <span v-if="stage.start || stage.end"
            >计划　{{ dates(stage.start, stage.end) }}
            <b v-if="overdue(stage)" class="danger">已逾期</b></span
          >
          <span v-if="stage.actualStart || stage.actualEnd"
            >实际　{{ dates(stage.actualStart, stage.actualEnd, true) }}</span
          >
          <span v-if="spaceName(stage.space)"
            >空间　{{ spaceName(stage.space) }}</span
          >
          <span v-if="stage.owner">负责人　{{ stage.owner }}</span>
        </div>
        <p v-if="stage.note" class="construction-content">{{ stage.note }}</p>
      </div>
      <div v-if="!readonly" class="detail-actions">
        <button v-if="!closed(stage)" @click="open('施工日志')">
          <Camera />记日志
        </button>
        <button class="solid" @click="open('更新状态')">
          {{ closed(stage) ? "重新打开" : "更新进度" }}
        </button>
      </div>
    </template>
    <div ref="toolbar" class="work-tools">
      <div class="work-tabs">
        <button
          v-for="t in tabs"
          :key="t"
          :aria-pressed="tab === t"
          @click="switchTab(t)"
        >
          {{
            t === "阶段"
              ? stage
                ? "施工日志"
                : "施工阶段"
              : t === "验收"
                ? "验收记录"
                : "问题整改"
          }}
          <span v-if="t === '验收' && counts.pending">{{
            counts.pending
          }}</span>
          <span v-if="t === '整改' && counts.issues">{{ counts.issues }}</span>
        </button>
      </div>
      <div
        v-if="tab === '阶段' && !stage && c.stages.length"
        class="work-filters"
      >
        <button
          v-for="(label, k) in {
            '': '全部',
            active: '进行中',
            planned: '待开始',
          }"
          :key="k"
          :class="{ on: filter === k }"
          @click="filter = k"
        >
          {{ label }}
        </button>
        <button
          class="filter-toggle"
          :class="{
            on:
              spaceFilter ||
              ownerFilter ||
              !['', 'active', 'planned'].includes(filter),
          }"
          @click="filtersPanel?.showModal()"
        >
          <SlidersHorizontal />筛选
        </button>
      </div>
      <div v-if="tab === '阶段' && !stage && filtered" class="filter-summary">
        <span>{{
          [statuses[filter as StageStatus], spaceName(spaceFilter), ownerFilter]
            .filter(Boolean)
            .join(" · ")
        }}</span>
        <button @click="resetFilters">重置</button>
      </div>
      <div v-if="tab !== '阶段'" class="work-filters">
        <button
          v-for="(label, k) in filterChoices"
          :key="k"
          :class="{ on: recordFilter === k }"
          @click="recordFilter = String(k)"
        >
          {{ label }}
        </button>
      </div>
      <div v-if="related" class="filter-summary">
        <span>{{
          c.inspections.find((i) => i.id === related)?.name
        }}</span><button @click="related = ''">清除关联</button>
      </div>
    </div>
    <template v-if="tab === '阶段' && !stage">
      <p v-if="!groups.length" class="empty">
        {{
          c.stages.length
            ? "没有符合条件的阶段"
            : "暂无施工阶段，可按实际装修安排新增。"
        }}
      </p>
      <div class="timeline">
        <template v-for="group in groups" :key="group[0].id">
          <div v-if="group.length > 1" class="step completed">
            <span class="node"><Check /></span>
            <button
              class="group-toggle"
              @click="toggleGroup(group[0].id)"
              :aria-expanded="expanded.has(group[0].id)"
            >
              <span
                ><b>已完成阶段（{{ group.length }}）</b
                ><small v-if="!expanded.has(group[0].id)">{{
                  group.map((s) => s.name).join("、")
                }}</small></span
              >
              <ChevronDown :class="{ rotated: expanded.has(group[0].id) }" />
            </button>
          </div>
          <template v-if="group.length === 1 || expanded.has(group[0].id)">
            <div
              v-for="s in group"
              :key="s.id"
              class="step"
              :class="[s.status, { late: overdue(s) }]"
            >
              <span class="node">
                <TriangleAlert v-if="overdue(s)" /><Check
                  v-else-if="s.status === 'completed'"
                /><Pause v-else-if="s.status === 'paused'" /><ClipboardCheck
                  v-else-if="s.status === 'inspection'"
                /><Minus v-else-if="closed(s)" />
              </span>
              <div class="stage-body">
                <button class="construction-stage" @click="select(s)">
                  <span class="stage-title"
                    ><b>{{ s.name }}</b
                    ><small v-if="stageInfo(s)">{{ stageInfo(s) }}</small></span
                  >
                  <span v-if="overdue(s)" class="danger">已逾期</span>
                  <span class="tag" :class="s.status">{{
                    statuses[s.status]
                  }}</span>
                  <b
                    v-if="
                      s.progress !== null &&
                      !['cancelled', 'na'].includes(s.status)
                    "
                    class="percent"
                    >{{ s.progress }}%</b
                  >
                  <ChevronRight />
                </button>
                <template v-if="s.status === 'active'">
                  <div v-if="s.progress !== null" class="meter">
                    <i :style="{ width: s.progress + '%' }" />
                  </div>
                  <small v-else-if="readonly">进度待填写</small>
                  <div class="activity">
                    <button @click="select(s)">
                      日志 {{ activity.get(s.id)?.logs }}
                    </button>
                    <button @click="select(s, '验收')">
                      验收 {{ activity.get(s.id)?.checks }}
                    </button>
                    <button
                      @click="select(s, '整改', 'pending')"
                      :class="{ danger: activity.get(s.id)?.issues }"
                    >
                      未结整改 {{ activity.get(s.id)?.issues }}
                    </button>
                  </div>
                  <div v-if="!readonly" class="shortcuts">
                    <button
                      class="solid"
                      @click="open('更新状态', undefined, s)"
                    >
                      {{ s.progress === null ? "填写进度" : "更新进度" }}
                    </button>
                    <button @click="open('施工日志', undefined, s)">
                      <Camera />记日志
                    </button>
                    <button
                      class="square"
                      :aria-label="s.name + '更多操作'"
                      @click="more(s)"
                    >
                      <Ellipsis />
                    </button>
                  </div>
                </template>
                <div v-else-if="!readonly && !closed(s)" class="shortcuts">
                  <button class="square" :aria-label="s.name + '更多操作'" @click="more(s)"><Ellipsis /></button>
                </div>
              </div>
            </div>
          </template>
        </template>
      </div>
    </template>
    <template v-else-if="tab === '阶段'">
      <p v-if="!logs.length" class="empty">
        暂无施工日志，记录现场进度与问题。
      </p>
      <article class="entry" v-for="{ log: l, issue } in logEntries" :key="l.id">
        <small>{{
          [
            l.day,
            spaceName(l.space),
            l.progress === null ? "" : l.progress + "%",
          ]
            .filter(Boolean)
            .join(" · ")
        }}</small>
        <p class="construction-content">{{ l.content }}</p>
        <p v-if="issue" class="log-problem">
          <b>发现问题</b> <span class="tag" :class="issue.status">{{ issueLabels[issue.status] }}</span>
          <br />{{ issue.description }}
        </p>
        <LogPhotos v-if="l.photos?.length || l.photo" :log="l" :photo-url="photoUrl"
          @preview="previewPhotos" @original="viewPhoto" />
        <button v-else-if="canEdit(l.stage)" type="button" class="supplement-photo" @click="open('补充照片', l)"><Camera />补充照片</button>
      </article>
    </template>
    <template v-else-if="tab === '验收'">
      <button
        class="new-check"
        v-if="stage && canEdit(stage.id)"
        @click="open('验收记录')"
      >
        <Plus />新建验收
      </button>
      <p v-if="!inspections.length" class="empty">
        {{
          recordFilter
            ? "没有符合条件的验收记录"
            : stage
              ? "暂无验收记录。"
              : "暂无验收记录。请从施工阶段新建验收。"
        }}
      </p>
      <article class="entry" v-for="i in inspections" :key="i.id">
        <details>
          <summary>
            <span
              ><b>{{ i.name }}</b
              ><small
                >{{ stage ? "" : getStage(i.stage)?.name + " · "
                }}{{ i.day }}</small
              ></span
            >
            <span class="tag" :class="statusOf(i)">{{
              labels[statusOf(i)]
            }}</span><ChevronDown />
            <small class="break">{{ inspectionSummary(i) }}</small>
          </summary>
          <small v-if="i.owner">参与人　{{ i.owner }}</small>
          <div v-for="x in i.items" :key="x.id" class="construction-check">
            <span
              >{{ x.name }}<small v-if="x.basis">依据　{{ x.basis }}</small
              ><small v-if="x.note">{{ x.note }}</small></span
            >
            <span :class="{ danger: x.result === 'fail' }">{{
              resultLabels[x.result]
            }}</span>
          </div>
          <button v-if="i.photo" @click="viewPhoto(i.photo)">查看照片</button>
        </details>
        <div class="actions">
          <button v-if="!stage" @click="select(getStage(i.stage)!, '验收')">
            查看阶段
          </button>
          <button
            v-if="c.issues.some((x) => x.inspection === i.id)"
            @click="jump('整改', '', i.id)"
          >
            查看整改
          </button>
          <button
            v-if="!i.submitted && canEdit(i.stage)"
            @click="open('验收记录', i)"
          >
            继续检查
          </button>
        </div>
      </article>
    </template>
    <template v-else>
      <p v-if="!issues.length" class="empty">
        {{
          recordFilter || related ? "没有符合条件的整改任务" : "暂无整改任务。"
        }}
      </p>
      <article class="entry" v-for="i in issues" :key="i.id">
        <details>
          <summary>
            <span
              ><b>{{ i.description }}</b
              ><small
                >{{ stage ? "" : getStage(i.stage)?.name + " · "
                }}{{ i.inspection ? "验收问题" : "施工日志问题" }}</small
              ></span
            >
            <span class="tag" :class="i.status">{{
              issueLabels[i.status]
            }}</span><ChevronDown />
            <small class="break" v-if="latestDay(i)"
              >最近处理　{{ latestDay(i) }}</small
            >
          </summary>
          <small v-if="!i.history.length">暂无处理记录</small>
          <div class="construction-check" v-for="h in i.history" :key="h.id">
            <span
              >{{
                h.action === "rectify"
                  ? "整改"
                  : h.result === "pass"
                    ? "复验通过"
                    : "复验不通过"
              }}
              · {{ h.day }}<small>{{ h.note }}</small></span
            >
            <button v-if="h.photo" @click="viewPhoto(h.photo)">照片</button>
          </div>
        </details>
        <LogPhotos v-if="i.log" :log="logById.get(i.log)" :photo-url="photoUrl"
          @preview="previewPhotos" @original="viewPhoto" />
        <div class="actions">
          <button v-if="!stage" @click="select(getStage(i.stage)!, '整改')">
            查看阶段
          </button>
          <template v-if="canEdit(i.stage)">
            <button v-if="i.status === 'open'" @click="open('整改记录', i)">
              提交整改
            </button>
            <button v-if="i.status === 'review'" @click="open('复验记录', i)">
              进行复验
            </button>
          </template>
        </div>
      </article>
    </template>
    <dialog
      ref="filtersPanel"
      class="sheet"
      aria-label="筛选阶段"
      @click.self="filtersPanel?.close()"
    >
      <div class="row">
        <h2>筛选阶段</h2>
        <button aria-label="关闭筛选" @click="filtersPanel?.close()">
          <X />
        </button>
      </div>
      <label
        >阶段状态<select v-model="filter">
          <option value="">全部状态</option>
          <option v-for="(label, k) in statuses" :key="k" :value="k">
            {{ label }}
          </option>
        </select></label
      >
      <label
        >施工空间<select v-model="spaceFilter">
          <option value="">全部空间</option>
          <option v-for="s in spaces" :key="s.id" :value="s.id">
            {{ s.name }}
          </option>
        </select></label
      >
      <label
        >负责人<select v-model="ownerFilter">
          <option value="">全部负责人</option>
          <option v-for="name in owners" :key="name">{{ name }}</option>
        </select></label
      >
      <div class="row">
        <button @click="resetFilters">重置</button
        ><button class="solid" @click="filtersPanel?.close()">查看结果</button>
      </div>
    </dialog>
    <dialog
      ref="menu"
      class="sheet more-sheet"
      aria-label="更多操作"
      @click.self="menu?.close()"
    >
      <template v-if="menuStage && canEdit(menuStage.id)">
        <div class="row">
          <h2>{{ menuStage.name }}</h2>
          <button aria-label="关闭更多" @click="menu?.close()"><X /></button>
        </div>
        <button @click="open('编辑阶段', undefined, menuStage)">
          编辑阶段
        </button>
        <button @click="open('验收记录', undefined, menuStage)">
          新建验收
        </button>
      </template>
    </dialog>
    <dialog
      ref="logPicker"
      class="sheet more-sheet"
      aria-label="选择施工阶段"
      @click.self="logPicker?.close()"
    >
      <div class="row">
        <h2>选择施工阶段</h2>
        <button aria-label="关闭" @click="logPicker?.close()"><X /></button>
      </div>
      <button
        v-for="row in logChoices"
        :key="row.id"
        class="line"
        @click="
          logPicker?.close();
          open('施工日志', undefined, row);
        "
      >
        {{ row.name }}<Camera />
      </button>
      <template v-if="!logChoices.length">
        <p>暂无可记日志的阶段</p>
        <button
          @click="
            logPicker?.close();
            open('新增阶段');
          "
        >
          <Plus />新增阶段
        </button>
      </template>
    </dialog>
    <div class="mask" v-if="mode" @keydown.esc="discard">
      <form class="sheet construction-form" @submit.prevent="save()">
        <div class="row">
          <h2>
            {{ mode === "更新状态" ? "更新进度" : mode
            }}<small v-if="target">{{ target.name }}</small>
          </h2>
          <button
            type="button"
            aria-label="取消"
            :disabled="busy"
            @click="discard"
          >
            <X />
          </button>
        </div>
        <template v-if="mode.includes('阶段')"
          ><label
            >阶段名称<input v-model="f.name" required maxlength="100" /></label
          ><label
            >空间<select v-model="f.space">
              <option value="">全屋 / 未指定</option>
              <option v-for="s in spaces" :value="s.id">{{ s.name }}</option>
            </select></label
          ><label
            >排序<input
              v-model.number="f.order"
              type="number"
              min="0"
              max="10000"
              required
          /></label>
          <div class="construction-filters">
            <label>计划开始<input v-model="f.start" type="date" /></label
            ><label>计划结束<input v-model="f.end" type="date" /></label>
          </div>
          <label>负责人<input v-model="f.owner" maxlength="100" /></label
          ><label>工作内容<textarea v-model="f.note" maxlength="1000" /></label
          ><label
            ><input type="checkbox" v-model="f.required" />
            必须通过验收才能完成</label
          ></template
        >
        <template v-else-if="mode === '更新状态'"
          ><label
            >阶段状态<select v-model="f.status">
              <option
                v-for="(label, k) in statuses"
                :value="k"
                :disabled="
                  !!target &&
                  closed(target) &&
                  !['active', 'planned'].includes(k)
                "
              >
                {{ label }}
              </option>
            </select></label
          ><label v-if="!['planned', 'completed'].includes(f.status)"
            >实际进度 (%)<input
              type="number"
              min="0"
              max="100"
              v-model="f.progress"
              placeholder="未确定可留空"
          /></label>
          <div v-if="f.status === 'completed' && blockers.length" class="warn">
            完成前请先处理
            <button
              v-for="b in blockers"
              :key="b.tab"
              type="button"
              @click="resolveBlocker(b.tab)"
            >
              {{ b.text }}<ChevronRight />
            </button>
          </div>
          <label>实际开始<input type="date" v-model="f.actualStart" /></label
          ><label v-if="f.status === 'completed'"
            >实际完成<input type="date" v-model="f.actualEnd" required /></label
          ><label
            >原因<input
              v-model="f.reason"
              :required="
                (!!target && closed(target)) ||
                ['cancelled', 'na'].includes(f.status)
              " /></label
        ></template>
        <template v-else
          ><label v-if="mode !== '补充照片'">日期<input type="date" required v-model="f.day" /></label>
          <div v-if="mode === '补充照片'" class="supplement-context"><small>{{ f.day }}</small><p class="construction-content">{{ f.content }}</p></div>
          <template v-else-if="mode === '施工日志'"
            ><label
              >施工内容<textarea
                required
                maxlength="2000"
                v-model="f.content"
              /></label
            ><label
              >空间<select v-model="f.space">
                <option value="">全屋 / 未指定</option>
                <option v-for="s in spaces" :value="s.id">{{ s.name }}</option>
              </select></label
            ><label
              >发现问题（选填，自动创建整改）<textarea
                v-model="f.problem"
                maxlength="1000"
              /></label
          ></template>
          <template v-else-if="mode === '验收记录'"
            ><label
              >验收名称<input
                v-model="f.name"
                maxlength="100"
                required /></label
            ><label>参与人<input v-model="f.owner" maxlength="100" /></label>
            <label
              >验收模板<select @change="applyTemplate">
                <option value="">按需追加检查项</option>
                <option v-for="t in templates">{{ t.title }}</option>
              </select></label
            >
            <small>检查项可修改，请按合同和现场情况逐项核对。</small>
            <article v-for="(x, n) in f.items" :key="x.id" class="record">
              <div class="row">
                <b>检查项 {{ n + 1 }}</b
                ><button
                  type="button"
                  :disabled="f.items.length === 1"
                  @click="f.items.splice(n, 1)"
                >
                  移除
                </button>
              </div>
              <label
                >检查内容<input
                  required
                  maxlength="150"
                  v-model="x.name" /></label
              ><label
                >检查依据<input
                  maxlength="500"
                  v-model="x.basis"
                  placeholder="合同、约定或专业检查依据" /></label
              ><label
                ><input type="checkbox" v-model="x.required" /> 必核项</label
              ><label
                >检查结果<select v-model="x.result">
                  <option v-for="(label, k) in resultLabels" :value="k">
                    {{ label }}
                  </option>
                </select></label
              ><label
                >结果说明<textarea v-model="x.note" maxlength="1000" />
              </label>
            </article>
            <button
              type="button"
              @click="f.items.push(blankItem())"
              :disabled="f.items.length >= 80"
            >
              <Plus /> 添加检查项
            </button></template
          >
          <template v-else
            ><label v-if="mode === '复验记录'"
              >复验结果<select v-model="f.result">
                <option value="pass">通过</option>
                <option value="fail">不通过</option>
              </select></label
            ><label
              >{{ mode === "整改记录" ? "整改处理说明" : "复验说明"
              }}<textarea required v-model="f.note" maxlength="1000" /></label
          ></template>
          <div v-if="mode === '施工日志' || mode === '补充照片'" class="log-photo-field">
            <div class="row photo-field-heading"><span>{{ mode === '补充照片' ? '现场照片' : '现场照片（选填）' }}</span><small aria-live="polite">{{ logPhotos.length }} / {{ MAX_LOG_PHOTOS }}</small></div>
            <input ref="photoInput" type="file" accept="image/png,image/jpeg,image/webp" multiple hidden
              :disabled="busy || reading || logPhotos.length >= MAX_LOG_PHOTOS" @change="addLogPhotos" />
            <div class="log-photo-grid">
              <div v-for="(item, index) in logPhotos" :key="item.id" class="photo-item">
                <button type="button" class="photo-tile" :aria-label="`预览照片 ${index + 1}`" :disabled="busy"
                  @click="previewPhotos(logPhotos.map(item => item.data), index)">
                  <img :src="item.data" :alt="item.name" />
                </button>
                <button type="button" class="photo-remove" :aria-label="`删除照片 ${index + 1}`" :disabled="busy || reading" @click="removeLogPhoto(index)"><X /></button>
              </div>
              <button v-if="logPhotos.length < MAX_LOG_PHOTOS" type="button" class="photo-tile add-photo"
                :disabled="busy || reading" @click="photoInput?.click()"><Plus /><span>{{ reading ? '读取中…' : '添加照片' }}</span></button>
            </div>
            <div v-if="photoError" class="photo-error-row"><small class="photo-error" role="alert">{{ photoError }}</small><button type="button" @click="photoError = ''">忽略本次选择</button></div>
            <small v-else>{{ logPhotos.length ? '已选择照片 · ' : '' }}单张最大 4 MB，支持 PNG、JPEG、WebP</small>
          </div>
          <label v-else
            >现场照片（选填）<input
              type="file"
              accept="image/png,image/jpeg,image/webp"
              @change="upload"
            /><small v-if="photo">已选择照片</small></label
          >
        </template>
        <p v-if="err" class="warn" role="alert">{{ err }}</p>
        <div v-if="conflict" class="actions">
          <button type="button" @click="refresh">刷新数据</button
          ><button type="button" @click="useLatest">已核对，继续编辑</button>
        </div>
        <template v-else
          ><button
            class="primary"
            :disabled="
              busy ||
              reading ||
              ((mode === '施工日志' || mode === '补充照片') && !!photoError) ||
              (mode === '补充照片' && !logPhotos.length) ||
              (mode === '更新状态' &&
                f.status === 'completed' &&
                !!blockers.length)
            "
          >
            {{
              busy ? "正在保存…" : mode === "验收记录" ? "保存草稿" : "保存"
            }}</button
          ><button
            v-if="mode === '验收记录'"
            type="button"
            class="construction-submit"
            :disabled="busy || reading"
            @click="save(true)"
          >
            提交验收 <ChevronRight /></button
        ></template>
      </form>
    </div>
    <dialog ref="photoPreview" class="photo-preview" aria-label="照片预览" @close="clearPreview"
      @keydown.left.prevent="movePreview(-1)" @keydown.right.prevent="movePreview(1)">
      <div class="row"><b>照片预览</b><small>{{ previewIndex + 1 }} / {{ previewImages.length }}</small>
        <button type="button" aria-label="关闭预览" @click="photoPreview?.close()"><X /></button></div>
      <div class="preview-image">
        <img v-if="previewSource && !previewFailed" :key="previewIndex" :src="previewSource" alt="现场照片预览" @error="previewFailed = true" />
        <p v-else>照片暂时无法查看</p>
      </div>
      <div v-if="previewImages.length > 1" class="preview-controls">
        <button type="button" :disabled="previewIndex === 0" @click="movePreview(-1)"><ChevronLeft />上一张</button>
        <button type="button" :disabled="previewIndex >= previewImages.length - 1" @click="movePreview(1)">下一张<ChevronRight /></button>
      </div>
    </dialog>
  </section>
  </div>
</template>

<style scoped src="./construction.css"></style>
