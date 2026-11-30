import { defineConfig } from 'vite';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import vue from '@vitejs/plugin-vue';
import yaml from '@rollup/plugin-yaml';
import { aliases, vueOptions } from './vite.shared';

function replace(source, from, to) {
  if (!source.includes(from)) throw new Error('Pinned Chatwoot source changed: ' + from);
  return source.replace(from, to);
}

const dashboard = '/app/javascript/dashboard/';
function removeNavigationCommands(code) {
  return code.replace(/  \{\n    id: '(?:goto_my_inbox|open_profile_settings)',.*?\n  \},\n/gs, '');
}

const edits = {
  'routes/dashboard/settings/profile/profile.routes.js': () => 'export default { routes: [] };',
  'modules/command-bar/composables/useGoToCommands.js': removeNavigationCommands,
  'composables/commands/useGoToCommandHotKeys.js': removeNavigationCommands,
  'i18n/index.js': (code) => code.replace(/^    '\.\/locale\/(?!en\/|zh_CN\/).*\n/gm, ''),
  'components/widgets/WootWriter/Editor.vue': (code) =>
    replace(
      code,
      'enableCannedResponses: { type: Boolean, default: true }',
      'enableCannedResponses: { type: Boolean, default: false }',
    ),
  'helper/APIHelper.js': () =>
    "export default axios => axios.create({ baseURL: '/chatwoot-preview/' });",
  'api/ApiClient.js': (code) =>
    replace(code, "window.location.pathname.includes('/app/accounts')", 'true').replace(
      "window.location.pathname.split('/')[3]",
      "'1'",
    ),
  'routes/index.js': (code) => {
    code = code.replaceAll('createWebHistory', 'createMemoryHistory');
    return replace(
      code,
      "const userAuthentication = store.dispatch('setUser');",
      `const userAuthentication = window.axios.get('/api/v1/profile').then(({data}) => {
    store.commit('SET_CURRENT_USER', data);
    store.commit('SET_CURRENT_USER_UI_FLAGS', { isFetching: false });
    store.commit('accounts/ADD_ACCOUNT', data.accounts[0]);
  });`,
    );
  },
  'components-next/sidebar/Sidebar.vue': (code) => {
    const brand = code.indexOf('      <div\n        class="flex gap-2 items-center min-w-0"');
    const actions = code.indexOf('      <div\n        class="flex gap-2 min-w-0"');
    const footer = code.indexOf('    <section\n      class="flex relative flex-col flex-shrink-0');
    const resize = code.indexOf('    <!-- Resize Handle (desktop only) -->');
    if (brand < 0 || actions <= brand || footer <= actions || resize <= footer)
      throw new Error('Pinned Chatwoot sidebar changed');
    code = code.slice(0, brand) + code.slice(actions, footer) + code.slice(resize);
    code = replace(code, "  store.dispatch('notifications/unReadCount');\n", '');
    code = code.replace(
      /^import (Logo|SidebarAccountSwitcher|SidebarProfileMenu|SidebarChangelogCard|SidebarChangelogButton) from .*;\n/gm,
      '',
    );
    code = replace(
      code,
      'class="bg-n-background flex flex-col text-sm',
      'class="shadeflow-conversation-sidebar flex flex-col text-sm',
    );
    return replace(
      code,
      '  ];\n});\n</script>',
      `  ].filter(item => !['Inbox', 'Captain', 'Calls', 'Reports', 'Campaigns', 'Portals'].includes(item.name))
    .map(item => item.name === 'Settings'
      ? { ...item, children: item.children.filter(child =>
        !['Settings Macros', 'Settings Canned Responses', 'Settings Sla'].includes(child.name)) }
      : item);
});
</script>`,
    );
  },
  'App.vue': (code) =>
    replace(
      code,
      code.slice(code.indexOf('      vueActionCable.init('), code.indexOf('\n    },\n  },\n};')),
      '',
    ),
  'components/widgets/conversation/MessagesView.vue': (code) => {
    code = replace(
      code,
      '    replyWindowBannerMessage() {',
      `    replyWindowBannerMessage() {
      if (this.isAnEmailChannel) {
        return this.currentChat.additional_attributes?.email_reply_disabled_reason || '此邮箱当前不可回复';
      }`,
    );
    return replace(
      code,
      '    replyWindowLink() {',
      "    replyWindowLink() {\n      if (this.isAnEmailChannel) return '';",
    );
  },
  'components/widgets/conversation/ReplyBox.vue': (code) => {
    code = replace(
      code,
      "import ReplyEmailHead from './ReplyEmailHead.vue';",
      "import ReplyEmailHead from './ReplyEmailHead.vue';\nimport MessageFormatter from 'shared/helpers/MessageFormatter';",
    );
    code = replace(
      code,
      '      if (this.isAnEmailChannel && !this.isPrivate) {',
      `      if (this.isAnEmailChannel && !this.isPrivate) {
        if (this.currentChat.additional_attributes?.email_reply) {
          messagePayload.emailHtmlContent = new MessageFormatter(messageWithQuote).formatMessage();
        }`,
    );
    code = replace(
      code,
      '<ReplyEmailHead\n          v-if="showReplyHead && isDefaultEditorMode"',
      `<div
          v-if="showReplyHead && isDefaultEditorMode && currentChat.additional_attributes?.email_reply"
          class="px-4 py-2 text-sm text-n-slate-11"
        >
          <div>收件人 {{ currentChat.additional_attributes.email_reply.to }}</div>
          <div>主题 {{ currentChat.additional_attributes.email_reply.subject }}</div>
        </div>
        <ReplyEmailHead
          v-else-if="showReplyHead && isDefaultEditorMode"`,
    );
    code = replace(
      code,
      "import ReplyBoxBanner from './ReplyBoxBanner.vue';",
      "import ReplyBoxBanner from './ReplyBoxBanner.vue';\nimport PreviewReview from '../../../../../../PreviewReview.vue';",
    );
    code = replace(code, '    ReplyBoxBanner,', '    ReplyBoxBanner,\n    PreviewReview,');
    return replace(
      code,
      '<div class="reply-box" :class="replyBoxClass">',
      `<div class="reply-box" :class="replyBoxClass">
    <PreviewReview
      v-if="conversationId && !isOnPrivateNote"
      :key="conversationId"
      :conversation-id="conversationId"
      @approved="$store.commit('ADD_MESSAGE', $event)"
    />`,
    );
  },
};

export default defineConfig({
  base: '/chatwoot-preview/',
  publicDir: false,
  plugins: [
    {
      name: 'isolated-chatwoot-dashboard',
      enforce: 'pre',
      transform(code, id) {
        if (!id.includes('/app/javascript/') || id.includes('?')) return;
        const file = id.split(dashboard)[1];
        if (edits[file]) code = edits[file](code);
        if (id.endsWith('/entrypoints/dashboard.js')) {
          code = "import { connectPreviewRouter } from '../../../preview-router.js';\n" + code;
          code = replace(code, 'initializeChatwootEvents();', '');
          code = replace(code, 'initializeAnalyticsEvents();', '');
          code = replace(
            code,
            "window.onload = () => {\n  app.mount('#app');\n};",
            "connectPreviewRouter(router);\napp.mount('#app');",
          );
        }
        return code.replace(
          /(["'`(])\/(dashboard\/images|assets\/images|brand-assets|integrations|audio|downloads|videos)\//g,
          '$1/chatwoot-preview/$2/',
        );
      },
      generateBundle() {
        const notices = new Map();
        for (const id of this.getModuleIds()) {
          const directory = id.match(/^(.*\/node_modules\/(?:@[^/]+\/)?[^/]+)\//)?.[1];
          if (!directory || notices.has(directory) || !existsSync(join(directory, 'package.json')))
            continue;
          const pkg = JSON.parse(readFileSync(join(directory, 'package.json'), 'utf8'));
          const files = readdirSync(directory, { withFileTypes: true })
            .filter(
              (entry) =>
                entry.isFile() && /^(licen[cs]e|copyright|notice)(\b|\.)/i.test(entry.name),
            )
            .map((entry) => readFileSync(join(directory, entry.name), 'utf8'));
          notices.set(
            directory,
            [`${pkg.name}@${pkg.version} ${JSON.stringify(pkg.license)}`, ...files].join('\n'),
          );
        }
        this.emitFile({
          type: 'asset',
          fileName: 'THIRD-PARTY-NOTICES.txt',
          source: [...notices.values()].sort().join('\n\n'),
        });
      },
    },
    vue(vueOptions),
    yaml(),
  ],
  resolve: { alias: aliases },
  build: { target: 'esnext' },
});
