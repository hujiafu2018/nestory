<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { Plus, ChevronRight, X, ShoppingBag, Check } from "lucide-vue-next";
type Base = { id: string; name: string };
type Purchase = Base & {
  space: string;
  spec: string;
  reference: string;
  owned: string;
  selected: string;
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
    expenses: (Base & { confirmed: number | null; net: number })[];
    spaces: Base[];
    revision: number;
  };
  leaf: Base[];
  hide: boolean;
  fmt: (v: number | null) => string;
  cents: (v: string) => number | null;
  send: (path: string, b: unknown, key: string, rev: number) => Promise<void>;
}>();
const emit = defineEmits(["budget", "refresh", "editing"]);
const focus = ref(""),
  query = ref(""),
  space = ref(""),
  status = ref(""),
  mode = ref(""),
  err = ref(""),
  busy = ref(false),
  chosen = ref<string[]>([]),
  f = ref<Record<string, string>>({});
const item = computed(() =>
  props.s.purchases.find((x) => x.id === focus.value),
);
const offers = (id: string) => props.s.offers.filter((o) => o.item === id);
const current = computed(() => offers(focus.value));
const selected = (x: Purchase) => offers(x.id).find((o) => o.id === x.selected);
const stage = (x: Purchase) =>
  x.selected ? "已选定" : offers(x.id).length ? "比价中" : "待选购";
const room = (x: Purchase) =>
  props.s.spaces.find((y) => y.id === x.space)?.name || "全屋公共";
const expense = (x: Purchase) =>
  props.s.expenses.find((y) => y.id === (x.owned || x.reference));
const filtered = computed(() =>
  props.s.purchases.filter(
    (x) =>
      (!space.value || (x.space || "-") === space.value) &&
      (!status.value || stage(x) === status.value) &&
      [
        x.name,
        x.spec,
        ...offers(x.id).flatMap((o) => [o.name, o.brand, o.vendor]),
      ]
        .join(" ")
        .toLowerCase()
        .includes(query.value.trim().toLowerCase()),
  ),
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
function show(id: string) {
  focus.value = id;
  chosen.value = offers(id)
    .slice(-4)
    .map((o) => o.id);
  window.scrollTo(0, 0);
}
const target = computed(() =>
  current.value.find((o) => o.id === f.value.offer),
);
let revision = 0,
  last = "",
  key = "";
watch(mode, (m) => emit("editing", !!m));
function open(m: string, o?: Offer) {
  if (props.hide) {
    err.value = "请先关闭金额隐藏";
    return;
  }
  err.value = "";
  mode.value = m;
  revision = props.s.revision;
  last = "";
  const x = item.value;
  f.value = {
    name: "",
    space: "",
    reference: "",
    category: props.leaf[0]?.id || "",
    offer: o?.id || "",
    mode: "direct",
    day: new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Shanghai" }),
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
async function submit() {
  if (busy.value) return;
  busy.value = true;
  err.value = "";
  try {
    const v = f.value,
      m = mode.value;
    let path = "purchases" + (item.value ? "/" + focus.value : "");
    let body: Record<string, unknown> = {
      name: v.name,
      spec: v.spec,
      space: v.space,
      deadline: v.deadline,
      reference: v.reference,
    };
    if (m === "添加方案") {
      path += "/offers";
      body = { ...v };
      if (v.mode === "direct") body.total = props.cents(v.total);
      else for (const k of Object.keys(fees)) body[k] = props.cents(v[k]);
    } else if (m === "选定方案" || m === "确认费用") {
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
      key = crypto.randomUUID();
      last = sig;
    }
    const old = current.value.length;
    await props.send(path, body, key, revision);
    if (m === "添加方案" && current.value.length > old)
      chosen.value = [...chosen.value.slice(-3), current.value[old].id];
    if (m === "新增采购") {
      query.value = space.value = status.value = "";
    }
    mode.value = "";
  } catch (e) {
    err.value =
      e instanceof TypeError ? "网络中断，请重试" : (e as Error).message;
  } finally {
    busy.value = false;
  }
}
</script>
<template>
  <section class="buy">
    <p class="warn" v-if="err && !mode">{{ err }}</p>
    <template v-if="!item">
      <div class="card">
        <div class="row">
          <h2>采购清单 · {{ filtered.length }}</h2>
          <button class="on" @click="open('新增采购')"><Plus />新增采购</button>
        </div>
        <input
          type="search"
          v-model="query"
          placeholder="搜索商品、品牌或商家"
        />
        <div class="row">
          <select v-model="space" aria-label="空间筛选">
            <option value="">全部空间</option>
            <option value="-">全屋公共</option>
            <option v-for="x in s.spaces" :value="x.id">{{ x.name }}</option>
          </select>
          <select v-model="status" aria-label="状态筛选">
            <option value="">全部状态</option>
            <option v-for="v in ['待选购', '比价中', '已选定']">{{ v }}</option>
          </select>
        </div>
      </div>
      <div v-if="!filtered.length" class="card empty">
        <ShoppingBag />
        <h2>
          {{ s.purchases.length ? "没有符合条件的采购项" : "准备买些什么？" }}
        </h2>
        <p>
          {{
            s.purchases.length
              ? "试试更换筛选条件"
              : "先记下商品，再比较不同商家的报价。"
          }}
        </p>
      </div>
      <div class="tiles">
        <button
          class="card tile"
          v-for="x in filtered"
          :key="x.id"
          @click="show(x.id)"
        >
          <div class="row">
            <h2>{{ x.name }}</h2>
            <span>{{ stage(x) }}</span>
          </div>
          <p>
            {{ room(x) }} · {{ offers(x.id).length }} 个方案
            {{ x.deadline ? " · 最晚下单 " + x.deadline : "" }}
          </p>
          <div class="row">
            <b
              >{{ selected(x)?.name || "查看详情" }}
              {{ selected(x) ? fmt(selected(x)!.total) : "" }}</b
            ><ChevronRight />
          </div>
        </button>
      </div>
    </template>
    <template v-else>
      <div class="card">
        <div class="row">
          <button @click="show('')">‹ 返回清单</button
          ><button @click="open('编辑采购')">编辑采购</button>
        </div>
        <h2>{{ item.name }} · {{ stage(item) }}</h2>
        <p>
          {{ room(item) }} {{ item.spec }}
          {{ item.deadline ? " · 最晚下单 " + item.deadline : "" }}
        </p>
        <div v-if="selected(item)" class="decision">
          <div class="row">
            <strong>已选 · {{ selected(item)!.name }}</strong
            >{{ fmt(selected(item)!.total) }}
          </div>
          <p v-if="!hide">{{ item.reason }}</p>
          <p v-if="expense(item)">
            关联费用 · {{ expense(item)!.name }}　确认额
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
                    }}<small v-if="o.id === item.selected">✓ 已选定</small>
                  </th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <th>含费总价</th>
                  <td v-for="o in visible">
                    <b>{{ fmt(o.total) }}</b
                    ><small>{{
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
                  <td v-for="o in visible">{{ o.day }}</td>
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
                      v-if="item.selected !== o.id"
                      class="on"
                      @click="open('选定方案', o)"
                    >
                      选定方案</button
                    ><Check v-else />
                  </td>
                </tr>
              </tbody>
            </table></div
        ></template>
      </div>
    </template>
    <div v-if="mode" class="mask">
      <form class="sheet" @submit.prevent="submit">
        <div class="row">
          <h2>{{ mode }}</h2>
          <button
            type="button"
            aria-label="取消"
            :disabled="busy"
            @click="
              mode = '';
              err = '';
            "
          >
            <X />
          </button>
        </div>
        <template v-if="mode.includes('采购')">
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
          <label v-if="!item?.owned"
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
          <label
            >对比参数（同名参数自动对齐）<textarea
              rows="3"
              v-model="f.params"
              placeholder="每行一个，例如 质保=3 年"
            ></textarea>
          </label>
          <label>商品链接<input type="url" v-model="f.link" /></label
          ><label>采价日期<input type="date" required v-model="f.day" /></label>
          <label>优缺点与承诺<input v-model="f.note" /></label>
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
        <button
          v-if="revision !== s.revision || err.includes('刷新')"
          type="button"
          @click="
            mode = '';
            err = '';
            emit('refresh');
          "
        >
          退出并刷新，重新核对
        </button>
        <button v-else class="primary" :disabled="busy">
          {{ busy ? "保存中…" : mode === "确认费用" ? "写入预算" : "保存" }}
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
.buy input[type="search"] {
  margin: 14px 0;
}
.tiles {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 310px), 1fr));
  gap: 14px;
}
.tile {
  display: block;
  text-align: left;
  color: var(--ink);
  margin: 0;
}
.tile span,
.decision {
  padding: 6px 12px;
  border-radius: 14px;
  background: var(--soft);
  color: var(--accent);
}
.tile span {
  flex: none;
}
.empty {
  text-align: center;
  padding: 55px 0;
}
.empty svg {
  width: 44px;
  height: 44px;
  color: var(--accent);
  margin: 12px;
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
.sheet .row label {
  min-width: 0;
  flex: 1;
  margin: 0;
}
.sheet .row:not(:first-child) {
  position: static;
}
</style>
