<script setup lang="ts">
import { computed, ref, watch } from "vue";
import ProfileDrawer from "./ProfileDrawer.vue";
import ProfileRow from "./ProfileRow.vue";
import { UsersRound, Plus, Ellipsis } from "lucide-vue-next";
const props = defineProps<{
  id: string;
  revision: number;
  api: (path: string, data?: unknown) => Promise<unknown>;
  refresh: () => Promise<void>;
  opened: boolean;
  navigate: (opened: boolean) => Promise<boolean>;
}>();
const emit = defineEmits<{ editing: [boolean] }>();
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
const opened = computed(() => props.opened);
const inviting = ref(false);
const selected = ref("");
function close() {
  if (!inviting.value && !editing.value) void props.navigate(false);
  clear();
}
watch([inviting, editing, busy], () => emit("editing", inviting.value || editing.value || busy.value));
watch(opened, (v) => { if (!v) clear(); });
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
  inviting.value = false;
  selected.value = "";
  error.value = "";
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
  <ProfileRow
    :icon="UsersRound"
    label="成员与权限"
    @click="navigate(true)"
    :hint="
      loading
        ? '加载中'
        : loadError
          ? '加载失败'
          : 1 + list.filter((m) => m.accepted).length + ' 位成员'
    "
  />
  <ProfileDrawer
    v-if="opened"
    :title="editing ? '调整权限' : inviting ? '邀请成员' : '成员与权限'"
    :locked="busy"
    @back="close"
  >
    <p v-if="loading" role="status">正在加载成员…</p>
    <div v-else-if="loadError" class="warn" role="alert">
      {{ loadError }}<button @click="loadMembers">重试加载成员</button>
    </div>
    <template v-else>
      <template v-if="!inviting && !editing">
        <div class="row"><b>我</b><small>项目所有者</small></div>
        <p v-if="!list.length">暂无其他成员</p>
        <div v-for="m in list" :key="m.phone" class="record">
          <div class="row">
            <div>
              <b>{{ m.phone }}</b>
              <small
                >{{ names[m.role] }} · {{ m.accepted ? "已加入" : "待接受"
                }}{{ m.finance ? " · 含财务权限" : "" }}</small
              >
            </div>
            <button
              class="more"
              :aria-label="'管理 ' + m.phone"
              :aria-expanded="selected === m.phone"
              :disabled="busy"
              @click="selected = selected === m.phone ? '' : m.phone"
            >
              <Ellipsis />
            </button>
          </div>
          <template v-if="selected === m.phone">
            <p>
              {{
                m.role === "viewer"
                  ? "只读施工记录、空间和照片"
                  : m.role === "editor"
                    ? "可维护施工进度、日志、验收和整改"
                    : "可维护施工、添加空间"
              }}{{ m.finance ? "，可读写预算、采购和流水，查看凭证" : "" }}
            </p>
            <div class="row">
              <button :disabled="busy" @click="edit(m)">调整权限</button>
              <button class="danger" :disabled="busy" @click="submit(m.phone)">
                {{ m.accepted ? "移除成员" : "撤销邀请" }}
              </button>
            </div>
          </template>
        </div>
        <p v-if="error" role="alert" class="warn">{{ error }}</p>
        <button
          class="primary"
          :disabled="busy"
          @click="
            clear();
            inviting = true;
          "
        >
          <Plus />邀请成员
        </button>
      </template>
      <form v-else @submit.prevent="submit()">
        <p v-if="!editing">
          通过已注册手机号发送站内邀请。对方接受后可查看全部施工记录、空间和照片。
        </p>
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
          {{ editing ? "保存权限" : "发送邀请" }}
        </button>
        <button type="button" :disabled="busy" @click="clear">取消</button>
      </form>
    </template>
  </ProfileDrawer>
</template>
<style scoped>
.more {
  width: 44px;
}
label {
  display: block;
  margin: 10px 0;
}
input,
select {
  margin-top: 5px;
}
</style>
