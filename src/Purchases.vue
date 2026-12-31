<script setup lang="ts">
import DetailBack from "./DetailBack.vue";
import { useDraft, restoreScroll } from "./useDraft";
import { today } from "./businessDate.mjs";
import { actions, labels, purchaseStage, isPriced, priceRequired } from "../progress.mjs";
import { displayDate } from "./listChrome";
import { status as paymentStatus, type Expense } from "./budgetView";
import { uuid } from "./uuid.mjs";
import { computed, ref, watch } from "vue";
import { Plus, ChevronRight, X, Check } from "lucide-vue-next";
import PurchaseList from "./PurchaseList.vue";
type Base = { id: string; name: string };
type Purchase = Base & {
  space: string;
  spec: string;
  reference: string;
  owned: string;
  selected: string;
  progress?: string | null;
  price_pending?: number;
  reason: string;
  deadline: string;
};
type Offer = Base & {
  item: string;
  total: number | null;
  brand: string;
  vendor: string;
  unit: string;
  qty: string;
  day: string;
  params: string;
  note: string;
  link: string;
  mode: string;
  price: number;
  shipping: number;
  install: number;
  discount: number;
};
const props = defineProps<{
  s: {
    purchases: Purchase[];
    offers: Offer[];
    categories: (Base & { parent: string })[];
    expenses: Expense[];
    spaces: Base[];
    revision: number;
  };
  leaf: Base[];
  hide: boolean;
  fmt: (v: number | null) => string;
  cents: (v: string) => number | null;
  detailId?: string;
  detailMatches?: boolean;
  navigateDetail: (id: string) => Promise<boolean>;
  refresh: () => Promise<boolean>;
  send: (path: string, b: unknown, key: string, rev: number) => Promise<string>;
}>();
const emit = defineEmits(["budget", "editing"]);
const focus = computed(() => props.detailId || ""),
  category = ref(""),
  query = ref(""),
  space = ref(""),
  status = ref(""),
  mode = ref(""),
  err = ref(""),
  busy = ref(false),
  chosen = ref<string[]>([]),
  f = ref<Record<string, string>>({});
type ParameterRow = { id: number; name: string; value: string };
const parameterRows = ref<ParameterRow[]>([]);
let parameterId = 0;
function addParameter() {
  parameterRows.value.push({ id: ++parameterId, name: "", value: "" });
}
function removeParameter(id: number) {
  parameterRows.value = parameterRows.value.filter((row) => row.id !== id);
}
function serializeParameters() {
  const lines: string[] = [];
  const names = new Set<string>();
  for (const [i, row] of parameterRows.value.entries()) {
    const name = row.name.trim(),
      value = row.value.trim();
    if (!name && !value) continue;
    if (!name || !value)
      throw new Error(`第 ${i + 1} 个参数请填写完整的名称和内容`);
    if (name.includes("="))
      throw new Error(`第 ${i + 1} 个参数名称不能包含等号`);
    if (names.has(name)) throw new Error(`参数名称重复：${name}`);
    names.add(name);
    lines.push(name + "=" + value);
  }
  const params = lines.join("\n");
  if (params.length > 2000) throw new Error("对比参数总长度不能超过 2000 字符");
  return params;
}
const editId = ref("");
const editTarget = computed(() => props.s.purchases.find(x => x.id === editId.value));
const item = computed(() =>
  props.detailMatches !== false ? props.s.purchases.find((x) => x.id === focus.value) : undefined,
);
const offersByItem = computed(() => {
  const index = new Map<string, Offer[]>();
  for (const o of props.s.offers) {
    if (!index.has(o.item)) index.set(o.item, []);
    index.get(o.item)!.push(o);
  }
  return index;
});
const offers = (id: string) => offersByItem.value.get(id) ?? [];
const spacesById = computed(
  () => new Map(props.s.spaces.map((x) => [x.id, x.name])),
);
const expensesById = computed(
  () => new Map(props.s.expenses.map((x) => [x.id, x])),
);
const current = computed(() => offers(focus.value));
const selected = (x: Purchase) => offers(x.id).find((o) => o.id === x.selected && (x.progress || isPriced(o.total)));
const stage = (x: Purchase) => purchaseStage(x, offers(x.id));
const progressTitle = (to: string) => to === "waiting" ? "待选购" : labels[to];
const room = (x: Purchase) => spacesById.value.get(x.space) || "全屋公共";
const expense = (x: Purchase) => expensesById.value.get(x.owned || x.reference);
function payment(x: Purchase) {
  const e = expense(x);
  return !e ? "未关联" : props.hide ? "••••" : paymentStatus(e);
}
const rows = computed(() =>
  props.s.purchases
    .filter(
      (x) =>
        (!space.value || (x.space || "-") === space.value) &&
        [
          x.name,
          x.spec,
          ...offers(x.id).flatMap((o) => [o.name, o.brand, o.vendor]),
        ]
          .join(" ")
          .toLowerCase()
          .includes(query.value.trim().toLowerCase()),
    )
    .map((x) => {
      const offer = selected(x);
      return {
        id: x.id,
        name: x.name,
        category: expense(x)?.category,
        room: room(x),
        deadline: x.deadline,
        count: offers(x.id).length,
        state: stage(x),
        payment: payment(x),
        offer: offer?.name,
        amount: props.fmt(offer?.total ?? null),
      };
    }),
);
const visible = computed(() =>
  current.value.filter((o) => chosen.value.includes(o.id)),
);
function params(o: Offer) {
  return new Map(
    o.params
      .split("\n")
      .filter((x) => x.trim())
      .map((x) => [x.split("=")[0].trim(), x.slice(x.indexOf("=") + 1).trim()]),
  );
}
const fields = computed(() =>
  Array.from(
    new Set(visible.value.flatMap((o) => Array.from(params(o).keys()))),
  ),
);
const comparable = computed(
  () =>
    visible.value.length > 1 &&
    visible.value.every(
      (o) =>
        o.total !== null &&
        o.unit &&
        o.qty &&
        o.unit === visible.value[0].unit &&
        o.qty === visible.value[0].qty,
    ),
);
const lowest = computed(() =>
  Math.min(...visible.value.map((o) => o.total ?? Infinity)),
);
let listY = 0;
watch(focus, (id, previous) => {
  if (id && !previous) listY = window.scrollY;
  chosen.value = offers(id)
    .slice(-4)
    .map((o) => o.id);
  void restoreScroll(id ? 0 : listY);
}, { immediate: true });
function show(id: string) { return props.navigateDetail(id); }
const target = computed(() =>
  current.value.find((o) => o.id === f.value.offer),
);
const conflict = ref(false),
  reviewed = ref(false);
let revision = 0,
  last = "",
  key = "";
watch(mode, (m) => emit("editing", !!m));
const mayDiscard = useDraft(mode, () => [f.value, parameterRows.value]);
function cancel() {
  if (!busy.value && mayDiscard()) mode.value = err.value = "";
}
function advance(to: string) {
  open("更新采购进度");
  f.value.to = to;
  f.value.offer = item.value!.selected;
}
function open(m: string, o?: Offer, row?: Purchase) {
  if (props.hide) {
    err.value = "请先关闭金额隐藏";
    return;
  }
  if (m === "选定方案" && !isPriced(o?.total)) {
    err.value = priceRequired;
    return;
  }
  err.value = "";
  conflict.value = reviewed.value = false;
  mode.value = m;
  revision = props.s.revision;
  last = "";
  parameterRows.value = [];
  if (m === "添加方案") addParameter();
  const x = row || item.value;
  editId.value = m === "编辑采购" ? x?.id || "" : "";
  f.value = {
    name: "",
    space: "",
    reference: "",
    category: props.leaf[0]?.id || "",
    offer: o?.id || "",
    mode: "direct",
    day: today(),
  };
  if (m === "编辑采购" && x)
    Object.assign(f.value, {
      name: x.name,
      spec: x.spec,
      deadline: x.deadline || "",
      space: x.space || "",
      reference: x.reference || "",
    });
}
const fees = {
  price: "单价",
  shipping: "运费",
  install: "安装费",
  discount: "优惠",
};
async function refreshDraft() {
  if (busy.value) return;
  busy.value = true;
  try {
    if (!(await props.refresh())) {
      err.value = "刷新失败，输入已保留，请重试";
      return;
    }
    revision = props.s.revision;
    conflict.value = false;
    reviewed.value = true;
    err.value = "";
  } finally {
    busy.value = false;
  }
}
async function submit() {
  if (busy.value || conflict.value || revision !== props.s.revision) return;
  busy.value = true;
  err.value = "";
  try {
    const v = f.value,
      m = mode.value;
    const id = m === "编辑采购" ? editId.value : item.value ? focus.value : "";
    let path = "purchases" + (id ? "/" + id : "");
    let body: Record<string, unknown> = {
      name: v.name,
      spec: v.spec,
      space: v.space,
      deadline: v.deadline,
      reference: v.reference,
    };
    if (m === "更新采购进度") {
      path += "/progress";
      body = { to: v.to, offer: v.offer, reason: "采购进度：" + progressTitle(v.to) };
    } else if (m === "添加方案") {
      path += "/offers";
      body = { ...v, params: serializeParameters() };
      if (v.mode === "direct") body.total = props.cents(v.total);
      else for (const k of Object.keys(fees)) body[k] = props.cents(v[k]);
    } else if (m === "选定方案" || m === "确认费用") {
      if (!isPriced(target.value?.total)) throw new Error(priceRequired);
      path += m === "选定方案" ? "/select" : "/apply";
      body = {
        offer: v.offer,
        reason: v.reason,
        total: target.value?.total,
        category: v.category,
      };
    }
    const sig = path + JSON.stringify(body);
    if (sig !== last) {
      key = uuid();
      last = sig;
    }
    const savedId = await props.send(path, body, key, revision);
    if (m === "添加方案") chosen.value = [...chosen.value.slice(-3), savedId];
    if (m === "新增采购") {
      category.value = query.value = space.value = status.value = "";
    }
    mode.value = "";
  } catch (e) {
    conflict.value = (e as { status?: number }).status === 412;
    err.value =
      e instanceof TypeError ? "网络中断，请重试" : (e as Error).message;
  } finally {
    busy.value = false;
  }
}
defineExpose({
  filterStage(value: string) {
    status.value = value;
  },
  addPurchase() {
    open("新增采购");
  },
  show,
});
</script>
<template>
  <section class="buy">
    <p class="warn" v-if="err && !mode">{{ err }}</p>
    <PurchaseList
      v-show="!focus"
      v-model:category="category"
      :categories="s.categories"
      v-model:query="query"
      v-model:space="space"
      v-model:status="status"
      :rows="rows"
      :spaces="s.spaces"
      :has-items="!!s.purchases.length"
      @add="open('新增采购')"
      @show="show"
      @edit="id => { const row = s.purchases.find(x => x.id === id); if (row) open('编辑采购', undefined, row); }"
    />
    <DetailBack v-if="focus" label="返回清单" @back="show('')" />
    <div class="card" v-if="focus && !item">
      <p>该采购项不存在或当前项目无权访问。</p>
    </div>
    <template v-if="item">
      <div class="card">
        <h2>{{ item.name }} · {{ stage(item) }}</h2>
        <p>
          {{ room(item) }} {{ item.spec }}
          {{ item.deadline ? " · 最晚下单 " + displayDate(item.deadline) : "" }}
        </p>
        <div v-if="selected(item)" class="actions progress-actions">
          <button
            v-for="action in actions(item, selected(item)?.total)"
            :key="action.to"
            :class="{ on: !action.undo }"
            @click="advance(action.to)"
          >
            {{ action.title }}
          </button>
        </div>
        <div v-if="selected(item)" class="decision">
          <div class="row">
            <strong>已选 · {{ selected(item)!.name }}</strong
            >{{ fmt(selected(item)!.total) }}
          </div>
          <p v-if="!hide">{{ item.reason }}</p>
          <p v-if="expense(item)">
            关联费用 · {{ expense(item)!.name }}（{{ payment(item) }}）　确认额
            {{ fmt(expense(item)!.confirmed) }}　净已付（整项）
            {{ fmt(expense(item)!.net) }}
          </p>
          <p v-if="item.reference">
            关联已有费用仅供参考，请到预算页核对整项金额。
          </p>
          <p v-else-if="selected(item)!.total === null">
            价格待确认，补充新方案后再确认费用。
          </p>
          <button v-else-if="!leaf.length" @click="emit('budget')">
            去预算页创建分类 →
          </button>
          <button v-else @click="open('确认费用', selected(item))">
            {{ item.owned ? "更新独立费用" : "确认预算费用" }} <ChevronRight />
          </button>
        </div>
      </div>
      <div class="card">
        <div class="row">
          <h2>方案比价</h2>
          <button class="on" @click="open('添加方案')"><Plus />添加方案</button>
        </div>
        <p v-if="!current.length">
          可以只记商家总价，也可以按数量、单价和附加费用计算。
        </p>
        <template v-else>
          <p>勾选最多 4 个方案。改价时新增方案，保留原报价。</p>
          <div class="actions">
            <label v-for="o in current"
              ><input
                type="checkbox"
                v-model="chosen"
                :value="o.id"
                :disabled="chosen.length >= 4 && !chosen.includes(o.id)"
              />
              {{ o.name }}</label
            >
          </div>
          <p v-if="visible.length > 1 && !comparable" class="warn">
            请核对数量、单位和含费总价。信息缺失或数量、单位不同，暂不计算差额。
          </p>
          <div class="matrix" v-if="visible.length">
            <table>
              <thead>
                <tr>
                  <th>对比项</th>
                  <th v-for="o in visible">
                    {{ o.name
                    }}<small v-if="o.id === selected(item)?.id">✓ 已选定</small>
                  </th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <th>含费总价</th>
                  <td v-for="o in visible">
                    <b>{{ fmt(o.total) }}</b><small>{{
                      o.mode === "direct" ? "商家报价" : "分项合计"
                    }}</small>
                  </td>
                </tr>
                <tr v-if="comparable">
                  <th>比最低价</th>
                  <td v-for="o in visible">{{ fmt(o.total! - lowest) }}</td>
                </tr>
                <tr>
                  <th>数量</th>
                  <td v-for="o in visible">
                    {{ o.qty || "未确认" }} {{ o.unit }}
                  </td>
                </tr>
                <tr>
                  <th>品牌 / 商家</th>
                  <td v-for="o in visible">
                    {{ o.brand || "—" }} / {{ o.vendor || "—" }}
                  </td>
                </tr>
                <tr v-for="k in fields">
                  <th>{{ k }}</th>
                  <td v-for="o in visible">
                    {{ params(o).get(k) || "未确认" }}
                  </td>
                </tr>
                <tr>
                  <th>采价日期</th>
                  <td v-for="o in visible">{{ displayDate(o.day) }}</td>
                </tr>
                <tr>
                  <th>备注</th>
                  <td v-for="o in visible">
                    {{ hide ? "—" : o.note || "—"
                    }}<a
                      v-if="o.link"
                      :href="o.link"
                      target="_blank"
                      rel="noreferrer"
                    >
                      商品链接 ↗</a
                    >
                  </td>
                </tr>
                <tr
                  v-if="visible.some((o) => o.mode === 'parts')"
                  v-for="(label, k) in fees"
                >
                  <th>{{ label }}</th>
                  <td v-for="o in visible">{{ fmt(o[k]) }}</td>
                </tr>
                <tr>
                  <th>决策</th>
                  <td v-for="o in visible">
                    <button
                      v-if="selected(item)?.id !== o.id && !item.progress && isPriced(o.total)"
                      class="on"
                      @click="open('选定方案', o)"
                    >
                      选定方案</button
                    ><Check v-else-if="selected(item)?.id === o.id" /><span v-else-if="!isPriced(o.total)">未定价，无法选定</span><span v-else
                      >—</span
                    >
                  </td>
                </tr>
              </tbody>
            </table>
          </div></template
        >
      </div>
    </template>
    <div v-if="mode" class="mask" @keydown.esc="cancel">
      <form class="sheet" @submit.prevent="submit">
        <div class="row">
          <h2>{{ mode }}</h2>
          <button
            type="button"
            aria-label="取消"
            :disabled="busy"
            @click="cancel"
          >
            <X />
          </button>
        </div>
        <template v-if="mode === '更新采购进度' && item">
          <h2>{{ item.name }} · {{ selected(item)?.name }}</h2>
          <p>{{ stage(item) }} → {{ progressTitle(f.to) }}</p>
          <p>仅记录采购进度，不会向商家下单或变更预算、付款及施工记录。</p>
        </template>
        <template v-else-if="mode.includes('采购')">
          <label
            >采购名称<input required v-model="f.name" maxlength="100"
          /></label>
          <label
            >使用空间<select v-model="f.space">
              <option value="">全屋公共</option>
              <option v-for="x in s.spaces" :value="x.id">{{ x.name }}</option>
            </select></label
          >
          <label>需求与规格<input v-model="f.spec" /></label
          ><label>最晚下单日期<input type="date" v-model="f.deadline" /></label>
          <label v-if="!(mode === '编辑采购' ? editTarget : item)?.owned"
            >关联已有费用（只读参考）<select v-model="f.reference">
              <option value="">暂不关联</option>
              <option
                v-for="x in s.expenses.filter(
                  (e) => !s.purchases.some((p) => p.owned === e.id),
                )"
                :value="x.id"
              >
                {{ x.name }}
              </option>
            </select></label
          >
        </template>
        <template v-else-if="mode === '添加方案'">
          <label
            >方案名称<input
              required
              v-model="f.name"
              placeholder="商品名或型号"
          /></label>
          <label
            >计价方式<select v-model="f.mode">
              <option value="direct">商家含费总价</option>
              <option value="parts">单价 × 数量 + 运费 + 安装费 − 优惠</option>
            </select></label
          >
          <label v-if="f.mode === 'direct'"
            >含费总价（元）<input
              v-model="f.total"
              inputmode="decimal"
              placeholder="未知可留空"
          /></label>
          <div class="row">
            <label>数量<input v-model="f.qty" inputmode="decimal" /></label
            ><label>单位<input v-model="f.unit" /></label>
          </div>
          <template v-if="f.mode === 'parts'"
            ><label v-for="(label, k) in fees"
              >{{ label }}（元）<input
                required
                v-model="f[k]"
                inputmode="decimal"
                placeholder="无费用填 0" /></label
          ></template>
          <div class="row">
            <label>品牌<input v-model="f.brand" /></label
            ><label>商家<input v-model="f.vendor" /></label>
          </div>
          <fieldset class="parameter-editor" :disabled="busy">
            <legend>对比参数（选填）</legend>
            <p class="parameter-hint">例如材质 / 实木，同名参数自动对齐。</p>
            <div
              v-for="(row, i) in parameterRows"
              :key="row.id"
              class="parameter-row"
            >
              <input
                v-model="row.name"
                :aria-label="'参数名称 ' + (i + 1)"
                placeholder="参数名称"
              />
              <input
                v-model="row.value"
                :aria-label="'参数内容 ' + (i + 1)"
                placeholder="参数内容"
              />
              <button
                type="button"
                :aria-label="'删除参数 ' + (i + 1)"
                @click="removeParameter(row.id)"
              >
                <X />
              </button>
            </div>
            <button type="button" class="add-parameter" @click="addParameter">
              <Plus /> 添加参数
            </button>
          </fieldset>
          <label>商品链接<input type="url" v-model="f.link" /></label
          ><label>采价日期<input type="date" required v-model="f.day" /></label>
          <label
            >优缺点与考量<textarea
              rows="2"
              v-model="f.note"
              maxlength="500"
              placeholder="自由记录优缺点、商家承诺或其他考量（选填）"
            ></textarea>
          </label>
        </template>
        <template v-else-if="item && target">
          <h2>{{ target.name }} · {{ fmt(target.total) }}</h2>
          <p v-if="mode === '选定方案'">仅记录选择。预算和付款保持不变。</p>
          <template v-else
            ><p v-if="item.owned">
              将替换「{{ expense(item)?.name }}」的确认额
              {{ fmt(expense(item)!.confirmed) }}，已付款不变。
            </p>
            <template v-else
              ><p>
                将为「{{
                  item.name
                }}」新增一项独立费用。请确认预算中尚未包含此项，避免重复记费。
              </p>
              <label
                >预算分类<select required v-model="f.category">
                  <option v-for="x in leaf" :value="x.id">{{ x.name }}</option>
                </select></label
              ></template
            >
            <p>
              确认后待付
              {{
                fmt(Math.max(0, target.total! - (expense(item)?.net || 0)))
              }}，超付
              {{
                fmt(Math.max(0, (expense(item)?.net || 0) - target.total!))
              }}。不会生成付款流水。
            </p></template
          >
          <label>原因<input required v-model="f.reason" /></label
        ></template>
        <p class="warn" v-if="err">{{ err }}</p>
        <p v-if="reviewed" role="status">
          已刷新，原输入已保留。请核对最新信息后再提交。
        </p>
        <button
          v-if="conflict || revision !== s.revision"
          type="button"
          :disabled="busy"
          @click="refreshDraft"
        >
          {{ busy ? "刷新中…" : "刷新并保留输入" }}
        </button>
        <button v-else class="primary" :disabled="busy">
          {{
            busy
              ? "保存中…"
              : mode === "更新采购进度"
                ? "确认更新"
                : mode === "确认费用"
                  ? "写入预算"
                  : "保存"
          }}
        </button>
      </form>
    </div>
  </section>
</template>
<style scoped>
.buy {
  grid-column: 1/-1;
  overflow-wrap: anywhere;
}
.progress-actions {
  display: flex;
  gap: 8px;
  margin: 12px 0;
}
.decision {
  padding: 6px 12px;
  border-radius: 14px;
  background: var(--soft);
  color: var(--accent);
}
.matrix {
  overflow: auto;
  margin-top: 18px;
}
table {
  border-spacing: 0;
  width: 100%;
  text-align: left;
  font-size: 14px;
}
td,
th {
  border-bottom: 1px solid var(--border);
  padding: 12px;
  min-width: 154px;
  max-width: 240px;
}
th:first-child {
  position: sticky;
  left: 0;
  background: var(--paper);
  min-width: 94px;
  width: 104px;
  color: var(--muted);
  font-weight: 500;
}
thead th,
.decision {
  background: var(--soft);
}
td b {
  color: var(--accent);
  font-size: 17px;
}
textarea {
  width: 100%;
  font: inherit;
  background: var(--bg);
  color: var(--ink);
  border: 1px solid var(--border);
  padding: 10px;
  border-radius: 12px;
}
.parameter-editor {
  min-width: 0;
  padding: 0;
  margin: 12px 0;
  border: 0;
}
.parameter-editor legend {
  padding: 0;
  font-size: 14px;
  color: var(--muted);
}
.parameter-hint {
  font-size: 12px;
  margin: 4px 0 8px;
}
.parameter-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1.2fr) 36px;
  align-items: center;
  gap: 6px;
  margin-bottom: 8px;
}
.parameter-row input {
  margin: 0;
  padding-inline: 8px;
}
.parameter-row button {
  color: var(--muted);
}
.add-parameter {
  gap: 6px;
  justify-content: flex-start;
}
.sheet .row label {
  min-width: 0;
  flex: 1;
  margin: 0;
}
.sheet .row:not(:first-child) {
  position: static;
}
</style>
