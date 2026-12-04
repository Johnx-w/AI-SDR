export const acquisitionResourceBudgetCode = 'ACQUISITION_RESOURCE_BUDGET';
export const acquisitionEvidenceYieldCode = 'ACQUISITION_EVIDENCE_YIELD';

const resourceLanes = new Set(['webCredits', 'modelCalls', 'directReads']);
const isUnits = (value) => Number.isSafeInteger(value) && value >= 0;

export function normalizeAcquisitionResourceLimits(limits) {
  if (limits == null) return;
  if (
    typeof limits !== 'object' ||
    Array.isArray(limits) ||
    Object.entries(limits).some(([lane, maximum]) => !resourceLanes.has(lane) || !isUnits(maximum))
  )
    throw new TypeError('获客资源上限须为已知资源对应的非负整数');
  return Object.keys(limits).length ? { ...limits } : undefined;
}

export function acquisitionResourceBudgetExhausted(lane) {
  return Object.assign(new Error('任务资源额度已用尽，已保留获客进度'), {
    code: acquisitionResourceBudgetCode,
    lane,
  });
}

export function isAcquisitionResourceBudget(error) {
  return error?.code === acquisitionResourceBudgetCode;
}

export function createAcquisitionResourceGate(store, jobId, limits) {
  const ceilings = normalizeAcquisitionResourceLimits(limits);
  if (!ceilings) return;
  if (!jobId) throw new TypeError('获客资源额度需要任务编号');
  return {
    reserve(lane, requestId, units = 1) {
      const ceiling = ceilings[lane];
      if (ceiling === undefined) return;
      if (!requestId || !isUnits(units) || !units)
        throw new TypeError('资源预约需要请求编号及正整数额度');
      if (!store.reserveResource(jobId, lane, requestId, units, ceiling))
        throw acquisitionResourceBudgetExhausted(lane);
    },
    settle(lane, requestId, units) {
      if (ceilings[lane] === undefined) return;
      if (!isUnits(units)) throw new TypeError('实际使用量须为非负整数');
      store.settleResource(jobId, lane, requestId, units);
    },
    release(lane, requestId) {
      if (ceilings[lane] !== undefined) store.releaseResource(jobId, lane, requestId);
    },
    usage: () => store.resourceUsage(jobId),
  };
}
