import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { chromium } from 'playwright-core';
import { createApp } from '../server/app.mjs';

const env = {};
const app = createApp({ env, localMailInspection: {} });
await new Promise((resolve) => app.listen(0, '127.0.0.1', resolve));
env.PORT = String(app.address().port);
const base = process.env.SECTION_PREVIEW_URL || 'http://127.0.0.1:' + env.PORT;
const executablePath = [
  process.env.MAIL_BROWSER_PATH,
  String.raw`C:\Program Files\Google\Chrome\Application\chrome.exe`,
  String.raw`C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe`,
  '/usr/bin/chromium',
  '/usr/bin/google-chrome',
].find((path) => path && existsSync(path));

const workspaces = [
  ['/automation', '获客任务'],
  ['/inbox?tab=followups', '邮件中心'],
  ['/documents', '单据平台'],
  ['/materials', '素材库'],
  ['/settings', 'API 连接'],
];

let browser;
try {
  browser = await chromium.launch({ executablePath, headless: true });
  const page = await browser.newPage();
  for (const [width, height] of [
    [1100, 713],
    [390, 640],
  ]) {
    await page.setViewportSize({ width, height });
    for (const [path, title] of workspaces) {
      await page.goto(base + path);
      const sidebar = page.getByRole('complementary', { name: title + '导航' });
      const heading = sidebar.locator('.section-nav-title');
      const content = page.locator('.section-content');
      await heading.waitFor();
      // Give empty workspaces the same scroll range as a long list.
      await content.evaluate((node) => {
        if (node.offsetHeight < 1600) node.style.minHeight = '1600px';
      });
      const initialTop = (await heading.boundingBox()).y;
      const sidebarTop = (await sidebar.boundingBox()).y;
      assert.ok(sidebarTop >= 0);
      await page.evaluate(() => window.scrollTo(0, 620));
      const scrollY = await page.evaluate(() => window.scrollY);
      assert.ok(scrollY > 500);
      assert.ok(
        Math.abs((await heading.boundingBox()).y - (initialTop - sidebarTop)) <= 1,
        path + ' at ' + width + 'px: secondary navigation should pin to the viewport top',
      );
      assert.ok((await content.boundingBox()).y < -400);
    }
  }

  await page.goto(base + '/leads');
  await page.getByRole('heading', { name: '客户库' }).first().waitFor();
  assert.equal(await page.locator('.section-nav').count(), 0);

  await page.setViewportSize({ width: 1100, height: 320 });
  await page.goto(base + '/inbox?tab=followups');
  await page.getByRole('tab', { name: '跟进任务' }).waitFor();
  await page.locator('.section-content').evaluate((node) => (node.style.minHeight = '1400px'));
  await page.evaluate(() => window.scrollTo(0, 600));
  const lastButton = page.getByRole('tab', { name: '跟进任务' });
  await lastButton.scrollIntoViewIfNeeded();
  assert.equal(await page.evaluate(() => window.scrollY), 600);
  assert.ok((await lastButton.boundingBox()).y + (await lastButton.boundingBox()).height <= 320);

  await page.setViewportSize({ width: 390, height: 640 });
  await page.goto(base + '/inbox?tab=followups');
  await page.getByRole('tab', { name: '跟进任务' }).waitFor();
  await page.locator('.section-content').evaluate((node) => (node.style.minHeight = '1400px'));
  await page.evaluate(() => window.scrollTo(0, 600));
  await lastButton.scrollIntoViewIfNeeded();
  assert.equal(await page.evaluate(() => window.scrollY), 600);
  const lastTabFits = await lastButton.evaluate((button) => {
    const strip = button.closest('.section-nav-groups');
    return (
      strip.scrollLeft > 0 &&
      button.getBoundingClientRect().right <= strip.getBoundingClientRect().right + 1
    );
  });
  assert.ok(lastTabFits);

  console.log(
    'PASS 5 个二级导航页面在桌面和窄屏吸顶，短屏侧栏与窄屏栏目可滚动，无二级导航的客户库通过对照核对',
  );
} finally {
  await browser?.close();
  await new Promise((resolve) => app.close(resolve));
}
