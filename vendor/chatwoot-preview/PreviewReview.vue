<script setup>
import { onBeforeUnmount, onMounted, ref } from 'vue';

const props = defineProps({ conversationId: { type: [Number, String], required: true } });
const emit = defineEmits(['approved']);
const draft = ref(null);
const content = ref('');
const editing = ref(false);
const saving = ref(false);
const error = ref('');
const controller = new AbortController();
const path = `/api/v1/accounts/1/conversations/${props.conversationId}/review`;

onMounted(async () => {
  try {
    const { data } = await window.axios.get(path, { signal: controller.signal });
    draft.value = data;
    content.value = data?.content || '';
  } catch {
    if (!controller.signal.aborted) error.value = '无法读取待审回复。';
  }
});
onBeforeUnmount(() => controller.abort());

async function approve() {
  if (saving.value || !content.value.trim()) return;
  saving.value = true;
  error.value = '';
  try {
    const { data: message } = await window.axios.post(path, {
      revision: draft.value.revision,
      content: content.value,
    });
    draft.value = null;
    emit('approved', message);
  } catch {
    error.value = '待审回复未提交，请重新打开会话核对。';
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <div v-if="draft" class="mb-2 rounded-lg border border-n-weak p-2 text-sm">
    <button
      type="button"
      class="rounded-md px-2 py-1 font-medium text-n-blue-11"
      :aria-expanded="editing"
      @click="editing = !editing"
    >
      待审回复 {{ draft.id }}
    </button>
    <div v-if="editing" class="grid gap-2 p-2">
      <textarea
        v-model="content"
        aria-label="待审回复正文"
        class="w-full rounded-lg border border-n-weak bg-n-solid-1 p-2"
        rows="2"
      />
      <button
        type="button"
        class="justify-self-end rounded-md bg-n-blue-9 px-3 py-1 text-white disabled:opacity-40"
        :disabled="saving || !content.trim()"
        @click="approve"
      >
        批准并模拟发送
      </button>
    </div>
  </div>
  <p v-if="error" role="alert" class="px-2 text-sm text-n-ruby-11">{{ error }}</p>
</template>
