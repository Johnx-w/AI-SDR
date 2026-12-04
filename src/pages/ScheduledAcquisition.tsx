import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { CalendarDays, ChevronDown, Pause, Pencil, Play, RefreshCw, X } from 'lucide-react';
import { Badge, Empty } from '../components/ui';
import {
  countryFor,
  isCountryScope,
  WORLDWIDE_COUNTRY,
  WORLDWIDE_LABEL,
} from '../domain/country-catalog';
import { BatchProgress } from '../components/BatchProgress';
import { acquisitionApi } from '../services/acquisition';
import type { AcquisitionSchedule } from '../domain/types';
import { scheduleRepeatLabel, scheduleZoneLabel } from '../domain/schedule-timing.mjs';
import {
  ALL_PRODUCTS_LABEL,
  directionLabels,
  environmentPreferenceLabels,
  isAllProductScope,
} from '../domain/acquisition-products.mjs';
import './ScheduledAcquisition.css';

const names = { enabled: '已启用', paused: '已暂停', closed: '已关闭', completed: '已结束' };
const runNames = {
  running: '运行中',
  stopping: '正在停止',
  paused: '已暂停',
  completed: '已完成',
  partial: '部分完成',
};
const isActivePlan = (plan: AcquisitionSchedule) =>
  plan.status !== 'closed' &&
  (plan.status !== 'completed' ||
    Boolean(plan.lastJob && ['running', 'stopping', 'paused'].includes(plan.lastJob.status)));
const time = (value: string | null) =>
  value
    ? new Date(value).toLocaleString('zh-CN', {
        timeZone: 'Asia/Shanghai',
        hour12: false,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
      })
    : '—';

export function ScheduledAcquisition() {
  const [plans, setPlans] = useState<AcquisitionSchedule[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [filter, setFilter] = useState('active');
  const [expanded, setExpanded] = useState('');
  const [firstTouchDrafts, setFirstTouchDrafts] = useState<
    Record<string, { enabled: boolean; revision: number }>
  >({});
  const readVersion = useRef(0);
  const reading = useRef(false);
  async function load(background = false) {
    if (reading.current) return;
    const version = ++readVersion.current;
    reading.current = true;
    if (!background) setLoading(true);
    try {
      const response = await acquisitionApi.schedules();
      if (version === readVersion.current) {
        setPlans(response.schedules);
        setError('');
      }
    } catch (e) {
      if (version === readVersion.current)
        setError(e instanceof Error ? e.message : '读取定时计划失败');
    } finally {
      if (version === readVersion.current) {
        reading.current = false;
        if (!background) setLoading(false);
      }
    }
  }
  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(true), 10000);
    return () => {
      clearInterval(timer);
      readVersion.current++;
      reading.current = false;
    };
  }, []);
  async function control(
    plan: AcquisitionSchedule,
    action: 'pause' | 'resume' | 'close' | 'delete',
  ) {
    setBusy(plan.id);
    setError('');
    try {
      const updated = await acquisitionApi.controlSchedule(
        plan.id,
        action,
        plan.sourceControlRevision || 0,
      );
      readVersion.current++;
      reading.current = false;
      setPlans((current) => current.map((p) => (p.id === plan.id ? updated : p)));
    } catch (e) {
      setError(e instanceof Error ? e.message : '操作失败');
    } finally {
      setBusy('');
    }
  }
  async function controlJob(id: string, action: 'stop' | 'resume' | 'pause' | 'delete') {
    setBusy(id);
    setError('');
    try {
      await acquisitionApi.controlJob(
        id,
        action,
        plans.find((plan) => plan.lastJob?.id === id)?.lastJob?.sourceControlRevision || 0,
      );
      readVersion.current++;
      reading.current = false;
      await load(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : '操作失败');
    } finally {
      setBusy('');
    }
  }
  async function toggleFirstTouch(plan: AcquisitionSchedule) {
    setBusy(plan.id);
    setError('');
    try {
      const updated = (await acquisitionApi.setAutomaticFirstTouch(
        'schedules',
        plan.id,
        firstTouchDrafts[plan.id]?.enabled ?? !plan.input.auto_first_touch,
        firstTouchDrafts[plan.id]?.revision ?? plan.sourceControlRevision ?? 0,
      )) as AcquisitionSchedule;
      readVersion.current++;
      reading.current = false;
      setPlans((current) => current.map((item) => (item.id === plan.id ? updated : item)));
      setFirstTouchDrafts((current) => {
        const next = { ...current };
        delete next[plan.id];
        return next;
      });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '自动首发设置失败');
    } finally {
      setBusy('');
    }
  }
  const activePlans = plans.filter(isActivePlan);
  const visible = filter === 'closed' ? plans.filter((plan) => !isActivePlan(plan)) : activePlans;
  return (
    <div className="acq-schedule-page">
      <header className="acq-schedule-heading">
        <div>
          <h1>定时计划</h1>
          <p className="muted">按计划时区触发，实际启动时间以北京时间显示</p>
        </div>
        <div className="schedule-actions">
          <button className="btn secondary" disabled={loading} onClick={() => void load()}>
            <RefreshCw size={15} /> 刷新
          </button>
          <Link className="btn primary" to="/automation?mode=scheduled">
            新建定时计划
          </Link>
        </div>
      </header>
      <div className="filter-chips schedule-filters" role="group" aria-label="计划状态">
        {[
          { value: 'active', label: '进行中的计划', count: activePlans.length },
          { value: 'closed', label: '已关闭计划', count: plans.length - activePlans.length },
        ].map(({ value, label, count }) => (
          <button
            key={value}
            className={filter === value ? 'selected' : ''}
            aria-pressed={filter === value}
            onClick={() => setFilter(value)}
          >
            <span>{label}</span>
            <small>{count}</small>
          </button>
        ))}
      </div>
      {error && (
        <div className="error-message" role="alert">
          {error}
        </div>
      )}
      {loading && !plans.length ? (
        <p className="muted">正在读取计划…</p>
      ) : !visible.length && !error ? (
        <Empty
          title={filter === 'closed' ? '暂无已关闭计划' : '暂无定时获客计划'}
          detail={
            filter === 'closed'
              ? '已关闭的计划和已结束的单次计划会显示在这里，可恢复仍有未来执行时间的已关闭计划。'
              : '在获客任务页设置国家、客户条件及执行时间，保存后会显示在这里。'
          }
        />
      ) : null}
      <div className="schedule-list" aria-busy={loading}>
        {visible.map((plan) => (
          <section
            className="panel schedule-card"
            key={plan.id}
            aria-labelledby={`plan-${plan.id}`}
          >
            <header className="schedule-card-heading">
              <div>
                <h2 id={`plan-${plan.id}`}>
                  <CalendarDays size={17} aria-hidden="true" />
                  {plan.name}
                </h2>
              </div>
              <Badge
                tone={
                  plan.status === 'enabled'
                    ? 'green'
                    : plan.status === 'paused'
                      ? 'amber'
                      : 'neutral'
                }
              >
                {names[plan.status]}
              </Badge>
            </header>
            <div className="schedule-overview">
              <div className="schedule-cadence">
                <span>执行安排</span>
                <strong>
                  {scheduleRepeatLabel(plan.timing)} · {plan.timing.times.join('、')}
                </strong>
                <small>
                  {plan.timing.startDate}
                  {plan.timing.repeat === 'once' ? '' : ' 起'} ·{' '}
                  {scheduleZoneLabel(plan.timing.timezone)}
                </small>
                {plan.timing.waitForPrevious && <small>同市场上一轮结束后补跑</small>}
              </div>
              <div className="schedule-target">
                <span>获客范围</span>
                <strong>
                  {plan.input.market_countries && plan.input.market_countries.length > 1
                    ? `${plan.input.market_countries.length} 个国家或地区`
                    : plan.input.country === WORLDWIDE_COUNTRY
                      ? WORLDWIDE_LABEL
                      : countryFor(plan.input.country)?.zh || plan.input.country}
                  {plan.input.country !== WORLDWIDE_COUNTRY &&
                  (plan.input.market_countries?.length || 0) <= 1 &&
                  isCountryScope(plan.input)
                    ? '全境'
                    : ''}
                  {plan.input.region ? ` / ${plan.input.region}` : ''}
                </strong>
                <small>
                  {isAllProductScope(plan.input)
                    ? `${ALL_PRODUCTS_LABEL}（成品、半成品和零件）`
                    : plan.input.products?.length
                      ? plan.input.products
                          .map(
                            (product) =>
                              `${product.label}（${directionLabels[product.direction]}）`,
                          )
                          .join('、')
                      : plan.input.product}
                  {isAllProductScope(plan.input) &&
                    plan.input.environment_preference &&
                    plan.input.environment_preference !== 'all' && (
                      <span>
                        {' '}
                        · {environmentPreferenceLabels[plan.input.environment_preference]}
                      </span>
                    )}
                </small>
                <small>
                  {(plan.input.market_countries?.length || 0) > 1
                    ? '每个国家或地区的目标'
                    : '每轮新增目标'}{' '}
                  {plan.input.target_count} 家
                </small>
              </div>
              <dl className="schedule-times">
                <div>
                  <dt>下次计划启动（北京时间）</dt>
                  <dd>{time(plan.nextRunAt)}</dd>
                </div>
                <div>
                  <dt>上次实际启动（北京时间）</dt>
                  <dd>{time(plan.lastRunAt)}</dd>
                  {plan.lastScheduledAt && (
                    <small className="muted">原排期 {time(plan.lastScheduledAt)}</small>
                  )}
                </div>
                <div>
                  <dt>已触发</dt>
                  <dd>{plan.runs} 次</dd>
                </div>
              </dl>
            </div>
            {plan.lastError && (
              <p className="schedule-wait" role="status">
                {plan.lastError}
              </p>
            )}
            <div className="schedule-policy">
              <label>
                <input
                  type="checkbox"
                  checked={
                    firstTouchDrafts[plan.id]?.enabled ?? plan.input.auto_first_touch === true
                  }
                  disabled={Boolean(busy) || plan.status === 'closed'}
                  onChange={(event) =>
                    plan.sourcePause?.outreachPlanId
                      ? setFirstTouchDrafts((current) => ({
                          ...current,
                          [plan.id]: {
                            enabled: event.target.checked,
                            revision: plan.sourceControlRevision || 0,
                          },
                        }))
                      : void toggleFirstTouch(plan)
                  }
                />
                获客后自动首发
              </label>
              {plan.sourcePause?.outreachPlanId && (
                <button
                  className="btn secondary"
                  disabled={Boolean(busy) || !firstTouchDrafts[plan.id] || !!plan.sourceDeletedAt}
                  onClick={() => void toggleFirstTouch(plan)}
                >
                  保存自动首发设置
                </button>
              )}
              <small>
                按已审核产品和可用邮箱为后续轮次匹配首发，缺项保留原因。关闭后停止待发邮件。
              </small>
            </div>
            <footer className="schedule-actions">
              {['enabled', 'paused'].includes(plan.status) && (
                <Link
                  className="btn secondary"
                  to={`/automation?edit=${encodeURIComponent(plan.id)}`}
                >
                  <Pencil size={15} />
                  编辑计划
                </Link>
              )}
              {plan.status === 'enabled' && (
                <button
                  className="btn secondary"
                  disabled={Boolean(busy)}
                  onClick={() => void control(plan, 'pause')}
                >
                  <Pause size={15} />
                  暂停计划
                </button>
              )}
              {['paused', 'closed'].includes(plan.status) && !plan.sourceDeletedAt && (
                <button
                  className="btn secondary"
                  disabled={Boolean(busy)}
                  onClick={() => void control(plan, 'resume')}
                >
                  <Play size={15} />
                  恢复计划
                </button>
              )}
              {plan.status !== 'closed' && (
                <button
                  className="btn subtle"
                  disabled={Boolean(busy)}
                  onClick={() => void control(plan, 'close')}
                >
                  <X size={15} />
                  关闭计划
                </button>
              )}
              {!plan.sourceDeletedAt && (
                <button
                  className="btn subtle"
                  disabled={Boolean(busy)}
                  onClick={() => {
                    if (window.confirm('删除来源计划将结束当前及后续执行，保留历史。确认删除？'))
                      void control(plan, 'delete');
                  }}
                >
                  删除来源计划
                </button>
              )}
            </footer>
            {plan.lastJob ? (
              <button
                className="schedule-latest"
                aria-expanded={expanded === plan.id}
                aria-controls={expanded === plan.id ? `plan-latest-${plan.id}` : undefined}
                onClick={() => setExpanded(expanded === plan.id ? '' : plan.id)}
              >
                <strong>最近一轮</strong>
                <span>
                  {plan.lastJob.sourceDeletedAt ? '来源已删除' : runNames[plan.lastJob.status]}
                  {' · '}新增 {plan.lastJob.inserted} 家
                </span>
                <span className="schedule-latest-toggle">
                  {expanded === plan.id ? '收起本轮任务' : '查看本轮任务'}
                  <ChevronDown size={16} aria-hidden="true" />
                </span>
              </button>
            ) : (
              <p className="schedule-latest-empty">最近一轮 · 暂无执行记录</p>
            )}
            {expanded === plan.id && plan.lastJob && (
              <div className="schedule-latest-detail" id={`plan-latest-${plan.id}`}>
                <BatchProgress
                  job={plan.lastJob}
                  busy={Boolean(busy)}
                  control={(action) => void controlJob(plan.lastJob!.id, action)}
                />
              </div>
            )}
          </section>
        ))}
      </div>
    </div>
  );
}
