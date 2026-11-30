window.chatwootConfig = {
  selectedLocale: 'zh_CN',
  enabledLanguages: [
    { iso_639_1_code: 'zh_CN', name: '简体中文' },
    { iso_639_1_code: 'en', name: 'English' },
  ],
  helpUrls: {},
  hostURL: location.origin,
  isEnterprise: false,
  allowedLoginMethods: [],
};
window.globalConfig = {
  INSTALLATION_NAME: 'Chatwoot',
  LOGO_THUMBNAIL: '/chatwoot-preview/brand-assets/logo_thumbnail.svg',
  LOGO: '/chatwoot-preview/brand-assets/logo.svg',
  GIT_SHA: 'f4a557e92b461634de7c7a241ceb479ad672bf22',
  IS_ENTERPRISE: false,
};
window.browserConfig = {};
if (new URLSearchParams(location.search).has('profile'))
  document.documentElement.dataset.shadeflowProfile = 'true';
if (
  window.parent !== window &&
  document.referrer &&
  new URL(document.referrer).origin === location.origin
) {
  const surface = window.parent
    .getComputedStyle(window.parent.document.documentElement)
    .getPropertyValue('--color-surface-muted');
  document.documentElement.style.setProperty('--shadeflow-sidebar-background', surface);
}

await import('./app/javascript/entrypoints/dashboard.js');
