import { chromium } from 'playwright-core';
import { lookup } from 'node:dns/promises';
import { publicAddress } from '../server/branding.mjs';
import { pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { verificationUrlKey } from '../server/acquisition-subject.mjs';
import { websiteScope } from '../server/website-metadata.mjs';
import { hasUsableResearchText, humanVerificationPage } from '../server/research-pages.mjs';

// The project and the public website use separate cookie jars. The binding exists only on the project page.
export async function connectReviewBrowser(browser, project, origin, resolveHost = lookup) {
  await project.exposeBinding('openAcquisitionVerification', async ({ frame }, sourceUrl) => {
    if (
      frame !== project.mainFrame() ||
      new URL(frame.url()).origin !== origin ||
      !websiteScope(sourceUrl)
    )
      throw new Error('请从项目执行记录打开候选官网');
    const addresses = await resolveHost(new URL(sourceUrl).hostname, { all: true });
    if (!addresses.length || addresses.some((a) => !publicAddress(a.address)))
      return { failure: 'address' };
    const context = await browser.newContext({ acceptDownloads: false });
    const page = await context.newPage();
    try {
      const original = new URL(sourceUrl);
      await page.goto(sourceUrl, { waitUntil: 'commit', timeout: 30000 });
      let previous = '';
      const deadline = Date.now() + 5 * 60 * 1000;
      while (Date.now() < deadline && !page.isClosed() && !project.isClosed()) {
        await delay(1000);
        if (page.isClosed()) break;
        const current = new URL(page.url());
        if (
          !websiteScope(current.href) ||
          verificationUrlKey(current.href) !== verificationUrlKey(original.href)
        )
          return { failure: 'redirect' };
        const snapshot = await page
          .evaluate(() => {
            if (
              document.readyState !== 'complete' ||
              document.querySelector('input[type=password]') ||
              document.querySelector(
                'iframe[src*="challenges.cloudflare.com"], iframe[src*="hcaptcha.com"], iframe[title*="challenge" i]',
              )
            )
              return null;
            return {
              title: document.title,
              text: (document.body?.innerText || '').slice(0, 50000),
              url: location.href,
            };
          })
          .catch(() => null);
        if (
          !snapshot ||
          snapshot.url !== current.href ||
          snapshot.text.trim().length < 40 ||
          /^(?:just a moment|access denied|attention required|verify you are human|security verification)/i.test(
            snapshot.title,
          ) ||
          humanVerificationPage(snapshot.text) ||
          !hasUsableResearchText(snapshot.text)
        ) {
          previous = '';
          continue;
        }
        if (snapshot.text === previous) return { url: snapshot.url, text: snapshot.text };
        previous = snapshot.text;
      }
      return { failure: page.isClosed() ? 'closed' : 'timeout' };
    } catch {
      return { failure: page.isClosed() ? 'closed' : 'unreadable' };
    } finally {
      await context.close();
      if (!project.isClosed()) await project.bringToFront();
    }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const project = new URL(process.argv[2] || 'https://47.76.84.114:8443');
  if (
    project.username ||
    project.password ||
    (project.protocol !== 'https:' &&
      !(project.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(project.hostname)))
  )
    throw new Error('请提供项目 HTTPS 地址');
  const browser = await chromium.launch({
    headless: false,
    ...(process.env.MAIL_BROWSER_PATH
      ? { executablePath: process.env.MAIL_BROWSER_PATH }
      : { channel: process.platform === 'win32' ? 'msedge' : 'chrome' }),
  });
  const page = await browser.newPage();
  page.once('close', () => void browser.close());
  await connectReviewBrowser(browser, page, project.origin);
  await page.goto(new URL('/automation?tab=runs', project).href);
}
