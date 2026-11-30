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

await import('./app/javascript/entrypoints/dashboard.js');
