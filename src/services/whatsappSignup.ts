export type SignupConfig = { appId: string; configId: string; version: string };
type SDK = {
  init(config: { appId: string; version: string; xfbml: boolean }): void;
  login(callback: (r: { authResponse?: { code?: string } }) => void, options: object): void;
};
function sdk() {
  return (window as Window & { FB?: SDK }).FB;
}
export function prepareSignup(config: SignupConfig): Promise<void> {
  return new Promise((resolve, reject) => {
    const init = () => {
      if (!sdk()) return reject(new Error('无法加载 Meta 登录。'));
      sdk()!.init({ appId: config.appId, version: config.version, xfbml: false });
      resolve();
    };
    if (sdk()) return init();
    const script =
      document.querySelector<HTMLScriptElement>('script[data-whatsapp-sdk]') ??
      document.createElement('script');
    script.addEventListener('load', init, { once: true });
    script.addEventListener(
      'error',
      () => {
        script.remove();
        reject(new Error('无法加载 Meta 登录。'));
      },
      { once: true },
    );
    if (!script.isConnected) {
      script.dataset.whatsappSdk = 'true';
      script.src = 'https://connect.facebook.net/en_US/sdk.js';
      script.async = true;
      document.head.append(script);
    }
  });
}
export function startSignup(
  config: SignupConfig,
  signal: AbortSignal,
): Promise<{ code: string; businessAccountId: string; phoneNumberId: string }> {
  return new Promise((resolve, reject) => {
    let code = '',
      businessAccountId = '',
      phoneNumberId = '';
    function cleanup() {
      clearTimeout(timer);
      window.removeEventListener('message', onMessage);
      signal.removeEventListener('abort', cancel);
    }
    function cancel() {
      cleanup();
      reject(new Error('Meta 授权未完成。'));
    }
    function finish() {
      if (code && businessAccountId && phoneNumberId) {
        cleanup();
        resolve({ code, businessAccountId, phoneNumberId });
      }
    }
    function onMessage(e: MessageEvent) {
      if (!['https://www.facebook.com', 'https://web.facebook.com'].includes(e.origin)) return;
      let m;
      try {
        m = typeof e.data === 'string' ? JSON.parse(e.data) : e.data;
      } catch {
        return;
      }
      if (m?.type !== 'WA_EMBEDDED_SIGNUP') return;
      if (m.event === 'CANCEL' || m.event === 'ERROR') return cancel();
      if (m.event === 'FINISH') {
        businessAccountId = m.data?.waba_id;
        phoneNumberId = m.data?.phone_number_id;
        finish();
      }
    }
    const timer = setTimeout(cancel, 300000);
    signal.addEventListener('abort', cancel, { once: true });
    window.addEventListener('message', onMessage);
    if (!sdk()) return cancel();
    try {
      sdk()!.login(
        (r) => {
          code = r.authResponse?.code ?? '';
          if (!code) return cancel();
          finish();
        },
        {
          config_id: config.configId,
          response_type: 'code',
          override_default_response_type: true,
          extras: { sessionInfoVersion: '3' },
        },
      );
    } catch {
      cancel();
    }
  });
}
