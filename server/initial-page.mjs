import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const routeModules = new Map([
  ['/', 'Dashboard'],
  ['/automation', 'Automation'],
  ['/leads', 'LeadLibrary'],
  ['/business', 'CustomerBusiness'],
  ['/inbox', 'OutreachCommunication'],
  ['/materials', 'ProductKnowledge'],
  ['/settings', 'ApiConnections'],
]);

export function pagePreloader(dist) {
  let links;
  return async (pathname) => {
    const route = routeModules.get(pathname);
    if (!route) return '';
    links ??= readFile(join(dist, '.vite', 'manifest.json'), 'utf8')
      .then((raw) => {
        const manifest = JSON.parse(raw);
        return new Map(
          [...routeModules.values()].map((name) => {
            const modules = new Set();
            const styles = new Set();
            const visited = new Set();
            const collect = (key) => {
              const chunk = manifest[key];
              if (!chunk || visited.has(key)) return;
              visited.add(key);
              modules.add(chunk.file);
              for (const css of chunk.css || []) styles.add(css);
              for (const dependency of chunk.imports || []) collect(dependency);
            };
            collect(`src/pages/${name}.tsx`);
            const safe = (file) => /^assets\/[\w.-]+$/.test(file);
            return [
              name,
              [
                ...[...modules]
                  .filter(safe)
                  .map((file) => `<link rel="modulepreload" crossorigin href="/${file}">`),
                ...[...styles]
                  .filter(safe)
                  .map((file) => `<link rel="preload" as="style" crossorigin href="/${file}">`),
              ].join(''),
            ];
          }),
        );
      })
      .catch(() => new Map());
    return (await links).get(route) || '';
  };
}

export function pageRenderer(dist) {
  let template;
  return async (path, initial, cookies = '') => {
    template ??= Promise.all([
      import(pathToFileURL(join(dist, 'server-render', 'entry-server.js')).href),
      readFile(join(dist, 'index.html'), 'utf8').then(async (html) => {
        const link = html.match(
          /<link\b[^>]*\brel="stylesheet"[^>]*\bhref="(\/assets\/[\w.-]+\.css)"[^>]*>/,
        );
        if (!link) return { html, cold: html };
        const css = await readFile(join(dist, link[1]), 'utf8');
        return {
          html,
          cold: html.replace(
            link[0],
            () => '<style data-initial-css="' + link[1] + '">' + css + '</style>',
          ),
          cookie: 'sf_style=' + link[1].split('/').pop(),
        };
      }),
    ]);
    const [{ renderPage }, styles] = await template;
    const html =
      styles.cookie && cookies.split(';').some((value) => value.trim() === styles.cookie)
        ? styles.html
        : styles.cold;
    const data = JSON.stringify(initial).replaceAll('<', '\\u003c');
    return html.replace(
      '<div id="root"></div>',
      () =>
        '<div id="root">' +
        renderPage(path, initial) +
        '</div><script type="application/json" id="initial-page">' +
        data +
        '</script>',
    );
  };
}
