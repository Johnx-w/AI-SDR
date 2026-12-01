import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { test } from 'node:test';
import { chromium } from 'playwright-core';
import { createServer } from 'vite';

const executablePath = [
  process.env.MAIL_BROWSER_PATH,
  chromium.executablePath(),
  String.raw`C:\Program Files\Google\Chrome\Application\chrome.exe`,
  String.raw`C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe`,
  '/usr/bin/chromium',
  '/usr/bin/google-chrome',
].find((path) => path && existsSync(path));

test(
  '社媒沟通从主导航进入并按平台和账号隔离会话',
  { skip: !executablePath, timeout: 45000 },
  async () => {
    const server = await createServer({
      mode: 'test',
      server: { host: '127.0.0.1', port: 0 },
      logLevel: 'silent',
    });
    try {
      await server.listen();
      const browser = await chromium.launch({ executablePath });
      try {
        const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
        await page.route('**/api/**', (route) =>
          route.request().url().includes('summary=reminders')
            ? route.fulfill({ json: { count: 0 } })
            : route.fulfill({ status: 503, json: {} }),
        );
        await page.goto('http://127.0.0.1:' + server.httpServer.address().port);
        await page.getByRole('link', { name: '社媒沟通', exact: true }).click();
        const navigation = page.getByRole('navigation', { name: '社媒沟通二级导航' });
        const list = page.getByRole('region', { name: '会话列表' });
        const people = () => list.locator('.social-conversation strong').allTextContents();
        for (const [channel, expected] of [
          ['WhatsApp', ['Amelia Brooks', 'Priya Shah']],
          ['Facebook', ['Chloe Wilson', 'Lucas Bernard']],
          ['LinkedIn', ['Noah Bennett']],
          ['X', ['Yuki Tanaka']],
          ['Instagram', ['Diego Martín']],
        ]) {
          await navigation
            .getByRole('button', { name: new RegExp('^' + channel + ' \\d+$') })
            .click();
          assert.deepEqual(await people(), expected);
        }
        await navigation.getByRole('button', { name: '工程项目', exact: true }).click();
        await list.getByText('没有找到会话', { exact: true }).waitFor();
        assert.deepEqual(await people(), []);

        await navigation.getByRole('button', { name: /^WhatsApp/ }).click();
        for (const [account, name] of [
          ['国际销售', 'Amelia Brooks'],
          ['售后支持', 'Priya Shah'],
        ]) {
          await navigation.getByRole('button', { name: account, exact: true }).click();
          assert.deepEqual(await people(), [name]);
          const thread = page.getByRole('region', { name: '会话内容' });
          await thread.getByText('WhatsApp · ' + account, { exact: true }).waitFor();
          await thread.getByRole('heading', { name, exact: true }).waitFor();
        }
      } finally {
        await browser.close();
      }
    } finally {
      await server.close();
    }
  },
);
