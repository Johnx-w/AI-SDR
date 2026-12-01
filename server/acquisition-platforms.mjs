import { domainToASCII } from 'node:url';
import { domainKey, thirdPartyPlatformDomains } from './website-identity.mjs';

export const postPlatforms = [
  {
    id: 'instagram',
    label: 'Instagram',
    domains: ['instagram.com'],
    querySite: 'instagram.com/p/',
    profileQuerySite: 'instagram.com',
  },
  {
    id: 'facebook',
    label: 'Facebook',
    domains: ['facebook.com'],
    querySite: 'facebook.com inurl:posts',
    profileQuerySite: 'facebook.com',
  },
  {
    id: 'linkedin',
    label: 'LinkedIn',
    domains: ['linkedin.com'],
    querySite: 'linkedin.com/posts/',
    profileQuerySite: 'linkedin.com/company/',
  },
  {
    id: 'x',
    label: 'X（Twitter）',
    domains: ['x.com', 'twitter.com'],
    querySite: 'x.com inurl:status',
  },
];

const websiteLabels =
  'facebook instagram linkedin youtube youtu tiktok twitter x pinterest reddit quora wikipedia alibaba made-in-china seek indeed jora glassdoor careerone adzuna jobsora jooble talent careerjet simplyhired ziprecruiter workforceaustralia hipages oneflare yellowpages truelocal localsearch hotfrog yelp houzz gumtree airtasker serviceseeking startlocal aussieweb dlook brownbook boombusinessdirectory cylex yably bark google bing amazon ebay eventbrite medium'.split(
    ' ',
  );
const websitePatterns = ['directory', 'findglocal', 'word-of-mouth', 'superpages'];
const websiteLabelsSet = new Set(websiteLabels);
export const configuredPlatformReason = '平台过滤设置';

const matchesDomain = (host, domain) => host === domain || host.endsWith('.' + domain);

export function isBuiltInWebsitePlatform(host) {
  return (
    host
      .split('.')
      .slice(0, -1)
      .some((label) => websiteLabelsSet.has(label)) ||
    websitePatterns.some((pattern) => host.includes(pattern))
  );
}

export function canonicalSocialHost(host) {
  const clean = host
    .replace(/^(?:www|m|mobile)\./, '')
    .replace(/^[a-z]{2}\.linkedin\.com$/, 'linkedin.com');
  return clean === 'twitter.com' ? 'x.com' : clean;
}

export function enabledPostPlatforms(filters) {
  return postPlatforms.filter(
    (platform) =>
      !filters?.disabledPostPlatforms.includes(platform.id) &&
      !filters?.blockedDomains.some((domain) => matchesDomain(platform.domains[0], domain)),
  );
}

export function isConfiguredPlatformBlocked(value, filters) {
  if (!filters) return false;
  const host = domainKey(value);
  const canonical = canonicalSocialHost(host);
  return (
    filters.blockedDomains.some(
      (domain) => matchesDomain(host, domain) || matchesDomain(canonical, domain),
    ) ||
    postPlatforms.some(
      ({ id, domains }) =>
        filters.disabledPostPlatforms.includes(id) &&
        (domains.includes(canonical) || domains.some((domain) => matchesDomain(host, domain))),
    )
  );
}

const initial = { disabledPostPlatforms: [], blockedDomains: [] };
const fail = (status, message) => Object.assign(new Error(message), { status });

function validateDomain(value) {
  const input = typeof value === 'string' ? value.trim().replace(/\.$/, '') : '';
  const host = /[/:?#@\s\\%]/.test(input) ? '' : domainToASCII(input).replace(/^www\./, '');
  if (
    host.length > 253 ||
    !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:[a-z]{2,63}|xn--[a-z0-9-]{1,59})$/.test(host)
  )
    throw fail(400, '请输入有效的域名，例如 example.com');
  return host;
}

export function initPlatformFilters(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS acquisition_platform_filters(
    id INTEGER PRIMARY KEY CHECK(id=1), revision INTEGER NOT NULL, data TEXT NOT NULL
  )`);
  db.prepare('INSERT OR IGNORE INTO acquisition_platform_filters VALUES (1, 0, ?)').run(
    JSON.stringify(initial),
  );
}

export function readPlatformFilters(db) {
  const row = db.prepare('SELECT revision,data FROM acquisition_platform_filters WHERE id=1').get();
  return { revision: row.revision, ...JSON.parse(row.data) };
}

export function savePlatformFilters(db, input) {
  const { revision, disabledPostPlatforms, blockedDomains } = input || {};
  if (
    !Number.isSafeInteger(revision) ||
    revision < 0 ||
    !Array.isArray(disabledPostPlatforms) ||
    disabledPostPlatforms.length > postPlatforms.length ||
    disabledPostPlatforms.some((id) => !postPlatforms.some((p) => p.id === id)) ||
    !Array.isArray(blockedDomains) ||
    blockedDomains.length > 100
  )
    throw fail(400, '平台设置格式无效，最多可添加 100 个域名');
  const settings = {
    disabledPostPlatforms: [...new Set(disabledPostPlatforms)].sort(),
    blockedDomains: [...new Set(blockedDomains.map(validateDomain))].sort(),
  };
  const saved = db
    .prepare(
      'UPDATE acquisition_platform_filters SET data=?, revision=revision+1 WHERE id=1 AND revision=?',
    )
    .run(JSON.stringify(settings), revision);
  if (!saved.changes) throw fail(409, '平台设置已更新，请刷新后重新保存');
  return { revision: revision + 1, ...settings };
}

export function describePlatformFilters(settings) {
  return {
    ...settings,
    postPlatforms: postPlatforms.map(({ id, label, domains }) => ({ id, label, domains })),
    websiteLabels: [...websiteLabels].sort(),
    websiteDomains: [...thirdPartyPlatformDomains].sort(),
    websitePatterns,
  };
}
