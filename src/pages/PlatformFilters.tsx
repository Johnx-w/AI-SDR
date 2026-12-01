import { useEffect, useState } from 'react';
import { acquisitionApi, type PlatformFilterSettings } from '../services/acquisition';
import './PlatformFilters.css';

export function PlatformFilters() {
  const [settings, setSettings] = useState<PlatformFilterSettings>();
  const [disabled, setDisabled] = useState<string[]>([]);
  const [domains, setDomains] = useState('');
  const [reload, setReload] = useState(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);

  function applySettings(value: PlatformFilterSettings) {
    setSettings(value);
    setDisabled(value.disabledPostPlatforms);
    setDomains(value.blockedDomains.join('\n'));
  }

  useEffect(() => {
    const controller = new AbortController();
    setError('');
    acquisitionApi.platformFilters(controller.signal).then(
      (value) => {
        if (!controller.signal.aborted) applySettings(value);
      },
      (err) => {
        if (!controller.signal.aborted) setError(err.message);
      },
    );
    return () => controller.abort();
  }, [reload]);

  async function save() {
    if (!settings) return;
    setSaving(true);
    setError('');
    setSaved(false);
    try {
      applySettings(
        await acquisitionApi.savePlatformFilters({
          revision: settings.revision,
          disabledPostPlatforms: disabled,
          blockedDomains: domains
            .split('\n')
            .map((value) => value.trim())
            .filter(Boolean),
        }),
      );
      setSaved(true);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  if (!settings)
    return error ? (
      <div className="panel acq-config-section">
        <p className="error-message" role="alert">
          {error}
        </p>
        <button className="btn secondary" onClick={() => setReload(reload + 1)}>
          重试
        </button>
      </div>
    ) : (
      <p role="status">正在读取平台设置…</p>
    );

  const changed =
    [...disabled].sort().join(',') !== settings.disabledPostPlatforms.join(',') ||
    domains !== settings.blockedDomains.join('\n');
  return (
    <div className="platform-filters">
      <form
        className="panel acq-config-section"
        onSubmit={(event) => {
          event.preventDefault();
          if (changed && !saving) void save();
        }}
      >
        <fieldset disabled={saving}>
          <legend>社媒来源</legend>
          <p className="muted">
            已启用的 Instagram、Facebook 和 LinkedIn 可发现企业主页及公开原帖。X
            支持公开原帖。账号归属由独立官网核实。
          </p>
          <div className="platform-filters-options">
            {settings.postPlatforms.map(({ id, label, domains: sites }) => (
              <label key={id}>
                <input
                  type="checkbox"
                  checked={!disabled.includes(id)}
                  onChange={(event) => {
                    setSaved(false);
                    setDisabled(
                      event.target.checked
                        ? disabled.filter((item) => item !== id)
                        : [...disabled, id],
                    );
                  }}
                />
                <span>
                  <strong>{label}</strong>
                  <small>{sites.join(' / ')}</small>
                  {!disabled.includes(id) && settings.blockedDomains.includes(sites[0]) && (
                    <small>该平台受自定义域名规则过滤</small>
                  )}
                </span>
              </label>
            ))}
          </div>
        </fieldset>
        <label className="platform-filters-domains">
          <strong>自定义过滤域名</strong>
          <span className="muted">
            每行填写一个域名，同时过滤其子域名。自定义域名优先于社媒开关。
          </span>
          <textarea
            value={domains}
            onChange={(event) => {
              setDomains(event.target.value);
              setSaved(false);
            }}
            rows={4}
            placeholder="example.com"
            disabled={saving}
          />
        </label>
        <p className="muted">
          保存后用于新建任务和定时计划的下一轮。进行中和已暂停的轮次沿用本轮设置。
        </p>
        {error && (
          <p className="error-message" role="alert">
            {error}
          </p>
        )}
        {saved && <p role="status">平台设置已保存</p>}
        <div className="platform-filters-actions">
          <button className="btn primary" disabled={saving || !changed}>
            {saving ? '正在保存…' : '保存设置'}
          </button>
          <button
            type="button"
            className="btn secondary"
            disabled={saving}
            onClick={() => {
              setSaved(false);
              setReload(reload + 1);
            }}
          >
            重新读取
          </button>
        </div>
      </form>
      <details className="panel acq-config-section platform-filters-defaults">
        <summary>查看内置官网过滤规则</summary>
        <p className="muted">
          以下平台页面会在官网搜索中排除。已启用的社媒公开原帖可进入获客核验。
        </p>
        <h3>平台域名标识</h3>
        <ul>
          {settings.websiteLabels.map((label) => (
            <li key={label}>{label}</li>
          ))}
        </ul>
        <h3>固定域名</h3>
        <ul>
          {settings.websiteDomains.map((domain) => (
            <li key={domain}>{domain}</li>
          ))}
        </ul>
        <h3>域名包含</h3>
        <ul>
          {settings.websitePatterns.map((pattern) => (
            <li key={pattern}>{pattern}</li>
          ))}
        </ul>
      </details>
    </div>
  );
}
