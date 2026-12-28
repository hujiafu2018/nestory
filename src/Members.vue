<script setup lang="ts">
import { ref, watch } from "vue";
import { UsersRound } from "lucide-vue-next";
const props = defineProps<{
  id: string;
  revision: number;
  api: (path: string, data?: unknown) => Promise<unknown>;
  refresh: () => Promise<void>;
}>();
type Member = {
  phone: string;
  role: string;
  finance: number;
  accepted: number;
};
const names: Record<string, string> = {
  viewer: "访客",
  editor: "施工协作者",
  manager: "管理人",
};
const list = ref<Member[]>([]),
  loading = ref(false),
  loadError = ref(""),
  busy = ref(false),
  error = ref(""),
  phone = ref(""),
  role = ref("viewer"),
  finance = ref(false);
const path = "projects/" + props.id + "/members";
const editing = ref(false);
function isMember(value: unknown): value is Member {
  if (!value || typeof value !== "object") return false;
  const m = value as Partial<Member>;
  return (
    typeof m.phone === "string" &&
    /^1[3-9]\d{9}$/.test(m.phone) &&
    typeof m.role === "string" &&
    Object.hasOwn(names, m.role) &&
    (m.accepted === 0 || m.accepted === 1) &&
    (m.finance === 0 || m.finance === 1)
  );
}
let request = 0;
async function loadMembers() {
  const current = ++request;
  loading.value = true;
  loadError.value = "";
  list.value = [];
  try {
    const result = await props.api(path);
    if (current !== request) return;
    if (
      !Array.isArray(result) ||
      !result.every(isMember) ||
      new Set(result.map((m) => m.phone)).size !== result.length
    )
      throw Error("成员数据格式异常，请检查服务端版本。");
    list.value = result;
  } catch (e) {
    if (current === request) loadError.value = (e as Error).message;
  } finally {
    if (current === request) loading.value = false;
  }
}
watch(() => props.revision, loadMembers, { immediate: true });
function clear() {
  editing.value = false;
  phone.value = "";
  role.value = "viewer";
  finance.value = false;
}
function edit(m: Member) {
  editing.value = true;
  phone.value = m.phone;
  role.value = m.role;
  finance.value = !!m.finance;
}
async function submit(remove?: string) {
  if (busy.value || loading.value || loadError.value) return;
  const target = remove || phone.value.trim();
  const grant = role.value === "manager" && finance.value;
  if (
    !confirm(
      remove
        ? "确认撤销 " + target + " 的邀请或权限？"
        : "确认向 " +
            target +
            " 开放全部施工记录、空间及照片？" +
            (grant ? "同时开放预算、采购与财务凭证读写。" : ""),
    )
  )
    return;
  busy.value = true;
  error.value = "";
  try {
    await props.api(path, {
      action: remove ? "remove" : "invite",
      phone: target,
      role: role.value,
      finance: grant,
      revision: props.revision,
    });
    clear();
    await props.refresh();
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    busy.value = false;
  }
}
</script>
<template>
  <section class="card">
    <h2><UsersRound />成员与权限</h2>
    <p v-if="loading" role="status">正在加载成员…</p>
    <div v-else-if="loadError" class="warn" role="alert">
      {{ loadError }}<button @click="loadMembers">重试加载成员</button>
    </div>
    <template v-else>
      <p v-if="!list.length">暂无其他成员</p>
      <p>
        通过已注册手机号发送站内邀请。对方接受后可查看全部施工记录、空间和照片。
      </p>
      <div v-for="m in list" :key="m.phone" class="record">
        <b>{{ m.phone }}</b><small
          >{{ names[m.role] }} · {{ m.accepted ? "已加入" : "待接受"
          }}{{ m.finance ? " · 含财务权限" : "" }}</small
        >
        <div class="row">
          <button :disabled="busy" @click="edit(m)">调整权限</button
          ><button class="danger" :disabled="busy" @click="submit(m.phone)">
            {{ m.accepted ? "移除成员" : "撤销邀请" }}
          </button>
        </div>
      </div>
      <form @submit.prevent="submit()">
        <label
          >成员手机号<input
            type="tel"
            maxlength="11"
            pattern="1[3-9][0-9]{9}"
            inputmode="numeric"
            v-model="phone"
            required
            :disabled="editing || busy"
        /></label>
        <label
          >项目角色<select v-model="role" :disabled="busy">
            <option v-for="(name, id) in names" :value="id">{{ name }}</option>
          </select></label
        >
        <small>{{
          role === "viewer"
            ? "只读施工内容"
            : role === "editor"
              ? "可维护施工进度、日志、验收和整改"
              : "可维护施工、添加空间"
        }}</small>
        <label v-if="role === 'manager'"
          ><input
            type="checkbox"
            v-model="finance"
          />允许读写预算、采购和流水，查看凭证</label
        >
        <p v-if="error" role="alert" class="warn">{{ error }}</p>
        <button class="primary" :disabled="busy">
          {{ editing ? "保存权限" : "邀请成员" }}
        </button>
        <button v-if="editing" type="button" :disabled="busy" @click="clear">
          取消
        </button>
      </form>
    </template>
  </section>
</template>
<style scoped>
label {
  display: block;
  margin: 10px 0;
}
input,
select {
  margin-top: 5px;
}
</style>
