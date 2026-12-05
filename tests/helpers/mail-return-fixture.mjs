import { parseDocument, DomUtils } from 'htmlparser2';

export const trackingEnv = {
  EMAIL_TRACKING_ENABLED: '1',
  EMAIL_TRACKING_BASE_URL: 'https://return-fixture.example',
  EMAIL_TRACKING_SECRET: 'fixture-secret-for-isolated-mail-tracking-2026',
};
export function signalUrls(html, kind) {
  const path = kind === 'open' ? '/open.gif?' : '/click?';
  return DomUtils.findAll(
    (node) => node.name === 'a' || node.name === 'img',
    parseDocument(html || '').children,
  )
    .map((node) => node.attribs.href || node.attribs.src)
    .filter(
      (value) => value?.startsWith(trackingEnv.EMAIL_TRACKING_BASE_URL) && value.includes(path),
    )
    .map((value) => new URL(value));
}
