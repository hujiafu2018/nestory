<script setup lang="ts">
import { computed, ref } from "vue";
import {
  Plus,
  ChevronRight,
  X,
  Camera,
  ClipboardCheck,
  Hammer,
} from "lucide-vue-next";
import {
  constructionSummary,
  inspectionStatus,
  type ConstructionState,
  type Stage,
  type StageStatus,
  type Inspection,
  type Issue,
  type CheckItem,
} from "../construction.mjs";
const props = defineProps<{
  readonly?: boolean;
  c: ConstructionState;
  spaces: { id: string; name: string }[];
  revision: number;
  initialTab?: string;
  send: (
    path: string,
    body: unknown,
    key: string,
    rev: number,
  ) => Promise<void>;
  viewPhoto: (id: string) => void;
}>();
const emit = defineEmits<{ editing: [value: boolean]; refresh: [] }>();
const statuses: Record<StageStatus, string> = {
  planned: "待开始",
  active: "进行中",
  paused: "已暂停",
  inspection: "待验收",
  completed: "已完成",
  cancelled: "已取消",
  na: "不适用",
};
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
const tab = ref(props.initialTab || "阶段"),
  selected = ref(""),
  filter = ref(""),
  spaceFilter = ref("");
const stage = computed(() =>
  props.c.stages.find((s) => s.id === selected.value),
);
const summary = computed(() => constructionSummary(props.c));
const stages = computed(() =>
  [...props.c.stages]
    .sort((a, b) => a.order - b.order)
    .filter(
      (s) =>
        (!filter.value || s.status === filter.value) &&
        (!spaceFilter.value || s.space === spaceFilter.value),
    ),
);
const today = () => new Date().toLocaleDateString("sv-SE");
const closed = (s: Stage) =>
  ["completed", "cancelled", "na"].includes(s.status);
const stageName = (id: string) =>
  props.c.stages.find((s) => s.id === id)?.name || "阶段";
const spaceName = (id: string | null) =>
  props.spaces.find((s) => s.id === id)?.name || "全屋 / 未指定";
const inspections = computed(() =>
  props.c.inspections
    .filter((i) => !selected.value || i.stage === selected.value)
    .slice()
    .reverse(),
);
const issues = computed(() =>
  props.c.issues
    .filter((i) => !selected.value || i.stage === selected.value)
    .slice()
    .reverse(),
);
const logs = computed(() =>
  props.c.logs
    .filter((i) => i.stage === selected.value)
    .slice()
    .reverse(),
);
const mode = ref(""),
  err = ref(""),
  busy = ref(false),
  reading = ref(false),
  photo = ref(""),
  conflict = ref(false);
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
  验收记录: "inspection",
  整改记录: "rectify",
  复验记录: "review",
};
let last = "",
  key = "",
  rev = 0,
  photoRead = 0;
const blankItem = (): CheckItem => ({
  id: crypto.randomUUID(),
  name: "",
  basis: "",
  required: true,
  result: "pending",
  note: "",
});
function open(m: string, i?: Inspection | Issue) {
  mode.value = m;
  err.value = "";
  conflict.value = false;
  photo.value = "";
  last = "";
  key = "";
  rev = props.revision;
  reading.value = false;
  ++photoRead;
  const s = stage.value;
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
  }
  emit("editing", true);
}
function close() {
  if (busy.value) return;
  mode.value = "";
  ++photoRead;
  reading.value = false;
  emit("editing", false);
}
function upload(e: Event) {
  const el = e.target as HTMLInputElement;
  const file = el.files?.[0];
  photo.value = "";
  err.value = "";
  const n = ++photoRead;
  if (!file) return;
  if (
    !["image/jpeg", "image/png", "image/webp"].includes(file.type) ||
    file.size > 4 * 1024 * 1024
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
  if (busy.value || reading.value) return;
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
  const body: Record<string, unknown> = {
    ...v,
    action,
    stageId: mode.value === "新增阶段" ? null : selected.value || null,
    progress: v.progress === "" ? null : Number(v.progress),
    photo: photo.value || undefined,
  };
  const sig = JSON.stringify(body);
  if (sig !== last) {
    last = sig;
    key = crypto.randomUUID();
  }
  try {
    await props.send("construction", body, key, rev);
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
function select(s: Stage) {
  selected.value = s.id;
  tab.value = "阶段";
}
function list(t: string) {
  selected.value = "";
  tab.value = t;
}
</script>

<template>
  <section class="card construction">
    <div class="row construction-heading">
      <div>
        <h2>施工与验收</h2>
        <small
          >{{ summary.completed }} / {{ summary.total }} 个阶段已完成</small
        >
      </div>
      <button v-if="!readonly && !selected" @click="open('新增阶段')">
        <Plus />新增阶段
      </button>
    </div>
    <div class="construction-summary">
      <div>
        <strong>{{
          summary.progress === null ? "—" : summary.progress + "%"
        }}</strong><small>总体进度</small>
      </div>
      <button @click="list('验收')">
        <strong>{{ summary.inspections }}</strong><small
          >未完成验收</small
        ></button
      ><button @click="list('整改')">
        <strong>{{ summary.issues }}</strong><small>开放整改</small>
      </button>
    </div>
    <div v-if="summary.progress !== null" class="bar">
      <i :style="{ width: summary.progress + '%' }" />
    </div>
    <div v-if="stage" class="record">
      <button @click="list('阶段')">‹ 返回阶段</button>
      <div class="row">
        <h2>{{ stage.name }}</h2>
        <span class="construction-chip">{{ statuses[stage.status] }}</span>
      </div>
      <p>
        {{ spaceName(stage.space) }} ·
        {{ stage.required ? "必须验收" : "验收非必需" }} ·
        {{ stage.progress === null ? "进度未填写" : stage.progress + "%" }}
      </p>
      <small
        >计划：{{ stage.start || "待排期" }} —
        {{ stage.end || "待排期" }}</small
      >
      <small
        >实际：{{ stage.actualStart || "—" }} —
        {{ stage.actualEnd || "—" }}</small
      >
      <p v-if="stage.owner">负责人：{{ stage.owner }}</p>
      <p v-if="stage.note">{{ stage.note }}</p>
      <div class="actions" v-if="!readonly">
        <button v-if="!closed(stage)" @click="open('编辑阶段')">编辑阶段</button
        ><button @click="open('更新状态')">
          {{ closed(stage) ? "重新打开" : "更新状态" }}</button
        ><button v-if="!closed(stage)" @click="open('施工日志')">
          <Camera />记日志</button
        ><button v-if="!closed(stage)" @click="open('验收记录')">
          <ClipboardCheck />新建验收
        </button>
      </div>
      <div class="scroll construction-tabs">
        <button
          v-for="t in ['阶段', '验收', '整改']"
          :class="{ on: tab === t }"
          @click="tab = t"
        >
          {{ t === "阶段" ? "施工日志" : t }}
        </button>
      </div>
      <template v-if="tab === '阶段'"
        ><p v-if="!logs.length">暂无施工日志，记录现场进度与问题。</p>
        <article v-for="l in logs" :key="l.id" class="record">
          <small
            >{{ l.day }} · {{ spaceName(l.space) }} ·
            {{ l.progress === null ? "进度未填写" : l.progress + "%" }}</small
          >
          <p class="construction-content">{{ l.content }}</p>
          <button v-if="l.photo" @click="viewPhoto(l.photo)">
            <Camera />现场照片
          </button>
        </article></template
      >
    </div>
    <template v-else
      ><div class="scroll construction-tabs">
        <button
          v-for="t in ['阶段', '验收', '整改']"
          :class="{ on: tab === t }"
          @click="list(t)"
        >
          {{ t }}
        </button>
      </div>
      <template v-if="tab === '阶段'"
        ><div class="construction-filters">
          <select v-model="filter" aria-label="阶段状态">
            <option value="">全部状态</option>
            <option v-for="(label, k) in statuses" :value="k">
              {{ label }}
            </option></select
          ><select v-model="spaceFilter" aria-label="施工空间">
            <option value="">全部空间</option>
            <option v-for="s in spaces" :value="s.id">{{ s.name }}</option>
          </select>
        </div>
        <p v-if="!stages.length">
          {{
            c.stages.length
              ? "没有符合条件的阶段"
              : "暂无施工阶段，可按实际装修安排新增。"
          }}
        </p>
        <button
          v-for="s in stages"
          :key="s.id"
          class="construction-stage line"
          @click="select(s)"
        >
          <span
            class="construction-dot"
            :class="{ complete: s.status === 'completed' }"
            ><Hammer /></span
          ><span class="stage-main"
            ><b>{{ s.name }}</b
            ><small
              >{{ spaceName(s.space) }} · {{ statuses[s.status]
              }}<span
                v-if="s.end && s.end < today() && !closed(s)"
                class="danger"
              >
                · 已逾期</span
              ></small
            ><small
              >{{ s.start || "待排期" }} — {{ s.end || "待排期" }}</small
            ></span
          ><span
            >{{ s.progress === null ? "—" : s.progress + "%" }} <ChevronRight
          /></span>
        </button>
      </template>
    </template>
    <template v-if="tab === '验收'"
      ><p v-if="!inspections.length">暂无验收记录。请从施工阶段新建验收。</p>
      <article v-for="i in inspections" :key="i.id" class="record">
        <div class="row">
          <b>{{ i.name }}</b><span class="construction-chip">{{
            labels[inspectionStatus(c, i)]
          }}</span>
        </div>
        <small>{{ stageName(i.stage) }} · {{ i.day }}</small>
        <div v-for="x in i.items" :key="x.id" class="construction-check">
          <span
            >{{ x.name }}<small v-if="x.basis">依据：{{ x.basis }}</small
            ><small v-if="x.note">{{ x.note }}</small></span
          ><span :class="{ danger: x.result === 'fail' }">{{
            resultLabels[x.result]
          }}</span>
        </div>
        <div class="actions">
          <button v-if="i.photo" @click="viewPhoto(i.photo)">查看照片</button
          ><button
            v-if="
              !readonly &&
              !i.submitted &&
              !closed(c.stages.find((s) => s.id === i.stage)!)
            "
            @click="
              selected = i.stage;
              open('验收记录', i);
            "
          >
            继续检查
          </button>
        </div>
      </article></template
    >
    <template v-if="tab === '整改'"
      ><p v-if="!issues.length">暂无整改任务。</p>
      <article v-for="i in issues" :key="i.id" class="record">
        <div class="row">
          <b>{{ i.description }}</b><span class="construction-chip">{{
            issueLabels[i.status]
          }}</span>
        </div>
        <small
          >{{ stageName(i.stage) }} ·
          {{ i.inspection ? "验收问题" : "施工日志问题" }}</small
        >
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
          ><button v-if="h.photo" @click="viewPhoto(h.photo)">照片</button>
        </div>
        <div
          class="actions"
          v-if="!readonly && !closed(c.stages.find((s) => s.id === i.stage)!)"
        >
          <button
            v-if="i.status === 'open'"
            @click="
              selected = i.stage;
              open('整改记录', i);
            "
          >
            提交整改</button
          ><button
            v-if="i.status === 'review'"
            @click="
              selected = i.stage;
              open('复验记录', i);
            "
          >
            进行复验
          </button>
        </div>
      </article></template
    >
    <div class="mask" v-if="mode">
      <form class="sheet construction-form" @submit.prevent="save()">
        <div class="row">
          <h2>{{ mode }}</h2>
          <button
            type="button"
            aria-label="取消"
            :disabled="busy"
            @click="close"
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
              <option v-for="(label, k) in statuses" :value="k">
                {{ label }}
              </option>
            </select></label
          ><label v-if="!['planned', 'completed'].includes(f.status)"
            >实际进度 (%)<input
              type="number"
              min="0"
              max="100"
              v-model="f.progress"
              placeholder="未确定可留空" /></label
          ><label>实际开始<input type="date" v-model="f.actualStart" /></label
          ><label v-if="f.status === 'completed'"
            >实际完成<input type="date" v-model="f.actualEnd" required /></label
          ><label
            >原因<input
              v-model="f.reason"
              :required="
                (!!stage && closed(stage)) ||
                ['cancelled', 'na'].includes(f.status)
              " /></label
        ></template>
        <template v-else
          ><label>日期<input type="date" required v-model="f.day" /></label>
          <template v-if="mode === '施工日志'"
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
          <label
            >现场照片（选填）<input
              type="file"
              accept="image/png,image/jpeg,image/webp"
              @change="upload"
            /><small v-if="photo">已选择照片</small></label
          >
        </template>
        <p v-if="err" class="warn">{{ err }}</p>
        <div v-if="conflict" class="actions">
          <button type="button" @click="refresh">刷新数据</button
          ><button type="button" @click="useLatest">已核对，继续编辑</button>
        </div>
        <template v-else
          ><button class="primary" :disabled="busy || reading">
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
  </section>
</template>
