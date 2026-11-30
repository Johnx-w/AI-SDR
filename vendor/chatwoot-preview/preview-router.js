export function connectPreviewRouter(router) {
  const home = '/app/accounts/1/dashboard';
  const available = (value) =>
    typeof value === 'string' &&
    /^\/app\/accounts\/1\/(?!\/)[a-z]/.test(value) &&
    !value.includes('\\') &&
    !value.includes('..');
  router.beforeEach(async (route) => {
    if (route.name === 'inbox_view') return home;
    if (route.name === 'inbox_view_conversation') {
      const { type, id } = route.params;
      return type === 'conversation' && /^\d+$/.test(id)
        ? `/app/accounts/1/conversations/${id}`
        : home;
    }
    if (!route.path.startsWith('/app/accounts/1/')) return home;
    if (
      /^\/app\/accounts\/1\/(profile|captain|calls|reports|campaigns|portals|settings\/(macros|canned-response|sla))(\/|$)/.test(
        route.path,
      )
    )
      return home;
    const selected = route.path.match(
      /^\/app\/accounts\/1\/(?:inbox\/(\d+)\/)?conversations\/(\d+)$/,
    );
    if (!selected) return;
    const [, inbox, id] = selected;
    try {
      await window.axios.get(`/api/v1/accounts/1/conversations/${id}`, {
        params: { inbox_id: inbox },
      });
    } catch {
      return home;
    }
  });
  router.afterEach((route, _previous, failure) => {
    if (!failure && available(route.fullPath)) {
      parent.postMessage(
        { type: 'chatwoot-preview-route', route: route.fullPath },
        location.origin,
      );
    }
  });
  window.addEventListener('message', (event) => {
    if (
      event.source === parent &&
      event.origin === location.origin &&
      event.data?.type === 'chatwoot-preview-navigate' &&
      available(event.data.route) &&
      event.data.route !== router.currentRoute.value.fullPath
    ) {
      void router.replace(event.data.route);
    }
  });
  const initial = new URLSearchParams(location.search).get('desk');
  void router.replace(available(initial) ? initial : home);
}
