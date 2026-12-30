<script setup lang="ts">
import { computed, ref } from "vue";
import { uuid } from "./uuid.mjs";
import { download } from "./transfer";
import { apiUrl } from "./deployment";
import type { createDemoApi } from "./demo.mjs";
import { useDraft } from "./useDraft";
type Row = {
  id: string;
  name: string;
  kind: string;
  contact?: string;
  phone?: string;
  note: string;
  purchase: string;
  supplier?: string;
  mime?: string;
  size?: number;
};
const props = defineProps<{
  s: {
    projectId: string;
    revision: number;
    records?: Row[];
    purchases: { id: string; name: string }[];
  };
  demo?: ReturnType<typeof createDemoApi> | null;
  refresh: () => Promise<boolean>;
  send: (path: string, b: unknown, key: string, rev: number) => Promise<string>;
}>();
const emit = defineEmits<{ editing: [boolean]; open: [string] }>();
const forms = ["供应商", "合同", "发票", "质保凭证"];
const query = ref(""),
  kind = ref(""),
  busy = ref(false),
  err = ref(""),
  editing = ref(false),
  sort = ref("");
const all = computed(() => props.s.records || []);
const suppliers = computed(() => all.value.filter((x) => x.kind === "供应商"));
const purchase = (id: string) =>
  props.s.purchases.find((p) => p.id === id)?.name;
const supplier = (id?: string) =>
  suppliers.value.find((p) => p.id === id)?.name;
const rows = computed(() => {
  const list = all.value.filter(
    (x) =>
      (!kind.value || kind.value === x.kind) &&
      [
        x.name,
        x.note,
        x.contact,
        x.phone,
        purchase(x.purchase),
        supplier(x.supplier),
      ]
        .join(" ")
        .toLowerCase()
        .includes(query.value.trim().toLowerCase()),
  );
  return sort.value
    ? list.sort((a, b) => a.name.localeCompare(b.name, "zh-CN"))
    : list;
});
const blank = () => ({
  id: "",
  kind: kind.value || "供应商",
  name: "",
  note: "",
  phone: "",
  contact: "",
  purchase: "",
  supplier: "",
});
const f = ref(blank()),
  file = ref<File>();
let revision = 0,
  key = "",
  last = "";
const stale = ref(false);
async function refreshDraft() {
  if (busy.value) return;
  busy.value = true;
  try {
    if (await props.refresh()) {
      revision = props.s.revision;
      stale.value = false;
      err.value = "资料已刷新，请核对保留的输入后再保存";
    } else err.value = "刷新失败，请重试";
  } finally {
    busy.value = false;
  }
}
const guard = useDraft(editing, () => [f.value, file.value?.name]);
function open(row?: Row) {
  f.value = { ...blank(), ...row };
  file.value = undefined;
  err.value = last = "";
  revision = props.s.revision;
  stale.value = false;
  editing.value = true;
  emit("editing", true);
}
function close(saved = false) {
  if (!saved && (busy.value || !guard())) return;
  editing.value = false;
  file.value = undefined;
  err.value = "";
  emit("editing", false);
}
async function save() {
  if (busy.value || stale.value || revision !== props.s.revision) return;
  busy.value = true;
  err.value = "";
  try {
    const body: Record<string, unknown> = { ...f.value };
    if (f.value.kind !== "供应商") {
      const selected = file.value;
      if (!selected || selected.size > 4194304)
        throw Error("请上传不超过 4 MB 的 PDF、PNG、JPEG 或 WebP");
      body.file = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(Error("无法读取文件"));
        reader.readAsDataURL(selected);
      });
    }
    const sig = JSON.stringify(body);
    if (sig !== last) {
      last = sig;
      key = uuid();
    }
    await props.send(
      "records" + (f.value.id ? "/" + f.value.id : ""),
      body,
      key,
      revision,
    );
    kind.value = query.value = "";
    close(true);
  } catch (e) {
    stale.value = (e as { status?: number }).status === 412;
    err.value = (e as Error).message;
  } finally {
    busy.value = false;
  }
}
async function get(row: Row) {
  if (busy.value) return;
  busy.value = true;
  err.value = "";
  try {
    const url = props.demo
      ? props.demo.document(props.s.projectId, row.id)
      : apiUrl("projects/" + props.s.projectId + "/records/" + row.id);
    const r = await fetch(url);
    if (!r.ok || r.headers.get("content-type") !== row.mime)
      throw Error("无法下载，请检查项目权限");
    download(await r.blob(), row.name + "." + row.mime!.split("/")[1]);
  } catch (e) {
    err.value = (e as Error).message;
  } finally {
    busy.value = false;
  }
}
</script>
<template>
  <section class="card records">
    <div class="row">
      <h2>供应商与资料</h2>
      <button class="on" @click="open()">新增资料</button>
    </div>
    <div class="record-tools">
      <input
        type="search"
        aria-label="搜索资料"
        v-model="query"
        placeholder="搜索供应商、联系人或采购"
      /><select aria-label="资料排序" v-model="sort">
        <option value="">最近添加</option>
        <option value="name">名称排序</option>
      </select>
    </div>
    <div class="scroll">
      <button
        v-for="k in ['', ...forms]"
        :class="{ on: kind === k }"
        @click="kind = k"
      >
        {{ k || "全部" }}
      </button>
    </div>
    <p v-if="err && !editing" role="alert" class="warn">{{ err }}</p>
    <div v-if="!rows.length" class="empty">
      <p>
        {{
          all.length
            ? "没有匹配的资料"
            : "暂无资料，可添加供应商、合同、发票或质保凭证。"
        }}
      </p>
      <button v-if="all.length" @click="query = kind = ''">清空筛选</button>
    </div>
    <details v-for="r in rows" :key="r.id" class="record">
      <summary>{{ r.kind }} · {{ r.name }}</summary>
      <p v-if="r.contact || r.phone">{{ r.contact }}　{{ r.phone }}</p>
      <p v-if="r.supplier">供应商 · {{ supplier(r.supplier) }}</p>
      <p v-if="r.note">{{ r.note }}</p>
      <div class="actions">
        <button v-if="r.purchase" @click="emit('open', r.purchase)">
          {{ purchase(r.purchase) }} ›
        </button>
        <button v-if="r.kind === '供应商'" @click="open(r)">编辑供应商</button
        ><button v-else :disabled="busy" @click="get(r)">
          下载 · {{ Math.ceil((r.size || 0) / 1024) }} KB
        </button>
      </div>
    </details>
    <div v-if="editing" class="mask" @keydown.esc="close()">
      <form class="sheet" @submit.prevent="save">
        <div class="row">
          <h2>{{ f.id ? "编辑供应商" : "新增资料" }}</h2>
          <button type="button" :disabled="busy" @click="close()">取消</button>
        </div>
        <label
          >类型<select v-model="f.kind" :disabled="!!f.id">
            <option v-for="k in forms">{{ k }}</option>
          </select></label
        >
        <label
          >名称<input v-model.trim="f.name" required maxlength="100"
        /></label>
        <label
          >关联采购<select v-model="f.purchase">
            <option value="">不关联</option>
            <option v-for="x in s.purchases" :value="x.id">{{ x.name }}</option>
          </select></label
        >
        <template v-if="f.kind === '供应商'"
          ><label>联系人<input v-model="f.contact" maxlength="100" /></label
          ><label
            >联系电话<input
              type="tel"
              v-model="f.phone"
              maxlength="50" /></label
        ></template>
        <template v-else
          ><label
            >供应商<select v-model="f.supplier">
              <option value="">不关联</option>
              <option v-for="x in suppliers" :value="x.id">{{ x.name }}</option>
            </select></label
          >
          <label
            >附件（PDF 或图片，最大 4 MB）<input
              type="file"
              required
              accept=".pdf,.jpg,.jpeg,.png,.webp"
              @change="
                file = ($event.target as HTMLInputElement).files?.[0]
              " /></label
        ></template>
        <label
          >售后与备注<textarea
            v-model="f.note"
            maxlength="1000"
            rows="3"
          ></textarea>
        </label>
        <p v-if="err" class="warn" role="alert">{{ err }}</p>
        <button
          v-if="stale || revision !== s.revision"
          type="button"
          :disabled="busy"
          @click="refreshDraft"
        >
          刷新并保留输入
        </button>
        <button v-else class="primary" :disabled="busy">
          {{ busy ? "保存中…" : "保存" }}
        </button>
      </form>
    </div>
  </section>
</template>
