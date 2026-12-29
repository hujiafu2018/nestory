<script setup lang="ts">
import { uuid } from "./uuid.mjs";
import { ref, shallowRef } from "vue";
import {
  DatabaseBackup,
  Download,
  FileSpreadsheet,
  Upload,
  ChevronRight,
} from "lucide-vue-next";
import { demoMode } from "./deployment";
import { makeBackup, previewBackup } from "./demo.mjs";
import { download, sheet, readSheet, readBudget } from "./transfer";
const props = defineProps<{
  backupMode: boolean;
  single: boolean;
  exportBudget: () => Promise<any>;
  personal: boolean;
  hidden: boolean;
  csrf: string;
  backupUrl: string;
  project: {
    name: string;
    categories: { id: string; name: string }[];
    spaces: { id: string; name: string }[];
    expenses: {
      name: string;
      space: string;
      category: string;
      plan: number | null;
      estimate: number | null;
      confirmed: number | null;
    }[];
  };
  create: (
    name: string,
    rows: ReturnType<typeof readSheet>,
    key: string,
  ) => Promise<void>;
}>();
const emit = defineEmits(["expired", "remove", "reset"]);
const busy = ref(false),
  message = ref(""),
  failed = ref(false);
defineExpose({ busy });
const input = ref<HTMLInputElement>(),
  backupInput = ref<HTMLInputElement>();
const restore = shallowRef<Awaited<ReturnType<typeof previewBackup>>>();
const pending = shallowRef<ReturnType<typeof readSheet>>();
const title = ref("");
let key = "";
function rekey() {
  key = uuid();
}
const stamp =
  "nestory:last-download:" +
  (demoMode ? "personal" : "sqlite") +
  ":" +
  props.backupUrl;
const last = ref(localStorage.getItem(stamp));
function cancel() {
  restore.value = undefined;
  pending.value = undefined;
  message.value = "";
}
async function run(task: () => Promise<void>) {
  if (busy.value) return;
  busy.value = true;
  message.value = "";
  failed.value = false;
  try {
    await task();
  } catch (e) {
    failed.value = true;
    message.value =
      e instanceof SyntaxError || e instanceof TypeError
        ? "无法读取数据，请检查文件或连接"
        : e instanceof DOMException
          ? "浏览器存储空间不足或访问受限"
          : (e as Error).message;
  } finally {
    busy.value = false;
  }
}
function backup() {
  run(async () => {
    let blob: Blob;
    if (props.personal)
      blob = new Blob([await makeBackup(localStorage)], {
        type: "application/json",
      });
    else {
      const res = await fetch(props.backupUrl, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json", "X-CSRF": props.csrf },
        body: "{}",
      });
      if (res.status === 401) {
        emit("expired");
        return;
      }
      if (
        !res.ok ||
        !res.headers.get("content-type")?.includes("application/octet-stream")
      )
        throw Error("备份失败，请检查服务和项目权限");
      blob = await res.blob();
    }
    download(
      blob,
      "Nestory-" + Date.now() + (props.personal ? ".json" : ".db"),
    );
    last.value = new Date().toLocaleString();
    localStorage.setItem(stamp, last.value);
    message.value =
      "已发起下载，请确认文件已保存。备份含全部项目及附件，请妥善保管。";
  });
}
function choose(el: HTMLInputElement, isBackup: boolean) {
  const file = el.files?.[0];
  el.value = "";
  if (!file || busy.value) return;
  cancel();
  run(async () => {
    if (file.size > (isBackup ? 32 : 4) * 1024 * 1024) throw Error("文件过大");

    if (isBackup)
      restore.value = await previewBackup(localStorage, await file.text());
    else {
      pending.value = await readBudget(file);
      title.value = file.name.replace(/\.(xlsx|xml)$/i, "").slice(0, 100);
      key = uuid();
    }
  });
}
function apply() {
  run(async () => {
    if (restore.value) {
      if (
        !confirm(
          restore.value.overwrite
            ? "将替换此浏览器的全部个人项目和附件，无法撤销。确认已备份现有数据并继续？"
            : "确认将此备份恢复为浏览器个人清单？",
        )
      )
        return;
      restore.value.restore();
      location.replace(location.pathname + "?personal");
    } else if (pending.value) {
      await props.create(title.value.trim(), pending.value, key);
      cancel();
    }
  });
}
function exportSheet() {
  return run(async () => {
    const p: typeof props.project = demoMode
      ? props.project
      : await props.exportBudget();
    sheet(
      p.expenses.map((x) => [
        p.categories.find((c) => c.id === x.category)?.name || "",
        p.spaces.find((c) => c.id === x.space)?.name || "",
        x.name,
        x.plan,
        x.estimate,
        x.confirmed,
      ]),
    );
  });
}
</script>
<template>
  <section class="data-panel">
    <p v-if="backupMode">
      {{
        personal
          ? "个人清单仅保存在此浏览器，清除网站数据前请备份。"
          : demoMode
            ? "示例与个人清单分开保存。可在这里恢复个人备份。"
            : !single
              ? "项目保存于当前服务，整库备份由部署者管理。"
              : "数据保存在本地服务，备份包含全部项目和附件，含账号校验信息，请妥善保管。"
      }}
    </p>
    <small v-if="backupMode && (personal || (!demoMode && single))"
      >上次发起备份下载 · {{ last || "暂无记录" }}</small
    >
    <p v-if="hidden" class="warn">请先显示金额，再导入、导出或恢复数据。</p>
    <fieldset :disabled="busy || hidden">
      <template v-if="backupMode">
        <button
          v-if="personal || (!demoMode && single)"
          class="line"
          @click="backup"
        >
          <DatabaseBackup />备份全部项目<span>{{
            personal ? "JSON" : "SQLite"
          }}</span>
        </button>
        <button v-if="demoMode" class="line" @click="backupInput?.click()">
          <Upload />恢复个人备份<ChevronRight />
        </button>
        <details v-else-if="single">
          <summary>如何恢复本地备份</summary>
          <p>
            仅使用自己导出的 .db
            文件。在项目目录执行下方命令，目标目录必须尚不存在。按 README
            切换服务目录并使用备份时的密码登录，原库保留。
          </p>
          <code>node restore.mjs 备份.db restored</code>
        </details>
        <input
          type="file"
          hidden
          ref="backupInput"
          accept=".json"
          @change="choose(backupInput!, true)"
        />
      </template>
      <template v-else>
        <button class="line" @click="exportSheet">
          <Download />{{
            project.expenses.length ? "导出当前预算表" : "下载空白预算模板"
          }}<span>Excel XLSX</span>
        </button>
        <button class="line" @click="input?.click()">
          <FileSpreadsheet />从预算表新建项目<ChevronRight />
        </button>
        <input
          type="file"
          hidden
          ref="input"
          accept=".xlsx,.xml"
          @change="choose(input!, false)"
        />
        <small
          >请用 Excel XLSX
          格式保存。仅交换费用和金额，按末级分类名合并，不含流水。{{
            demoMode && !personal
              ? "新项目保存在演示区，恢复示例时会被清除。"
              : ""
          }}</small
        >
      </template>
      <div v-if="pending || restore" class="review">
        <template v-if="pending"
          ><label
            >新项目名称<input v-model="title" maxlength="100" @input="rekey"
          /></label>
          <p>共 {{ pending.length }} 项费用，原项目保留。</p></template
        >
        <template v-if="restore"
          ><b>个人备份预览</b>
          <p>{{ restore.summary }}</p>
          <p v-if="restore.overwrite" class="danger">
            将覆盖此浏览器的全部个人项目，请先下载当前备份。
          </p></template
        >
        <div class="row">
          <button @click="cancel">取消</button
          ><button :disabled="!!pending && !title.trim()" @click="apply">
            {{ restore ? "确认恢复" : "确认新建项目" }}
          </button>
        </div>
      </div>
    </fieldset>
    <p v-if="message || busy" role="status" :class="{ warn: failed }">
      {{ busy ? "正在处理…" : message }}
    </p>
    <details v-if="backupMode && demoMode">
      <summary>清理本地数据</summary>
      <button
        class="danger"
        :disabled="busy"
        @click="emit(personal ? 'remove' : 'reset')"
      >
        {{ personal ? "移除此浏览器的个人清单" : "恢复演示数据" }}
      </button>
    </details>
  </section>
</template>
<style scoped>
fieldset {
  margin: 0;
  padding: 0;
  min-width: 0;
  border: 0;
}
input[hidden] {
  display: none;
}
.line {
  justify-content: flex-start;
}
.line > :last-child {
  margin-left: auto;
}
.review {
  padding: 14px;
  background: var(--soft);
  border-radius: 14px;
  margin-top: 12px;
}
</style>
