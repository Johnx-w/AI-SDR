export const nativeRequirements = ['TAVILY_API_KEY', 'DEEPSEEK_API_KEY'];

const configured = (value) => typeof value === 'string' && Boolean(value.trim());
const configError = (message) => Object.assign(new Error(message), { status: 503 });

export function providerBaseUrl(value, name) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw configError(name + ' 必须是有效的 HTTPS 地址');
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash)
    throw configError(name + ' 必须使用 HTTPS，且不能包含账号、密码、查询参数或片段');
  return url.href.replace(/\/+$/, '');
}

// Only this boundary knows provider names, legacy variable aliases and endpoints.
// The acquisition/research flow consumes the same contract for every provider.
export function researchProviderConfig(env = {}) {
  const webProvider = env.WEB_SEARCH_PROVIDER?.trim() || 'tavily';
  const modelProvider = env.RESEARCH_MODEL_PROVIDER?.trim() || 'deepseek';
  if (!['tavily', 'deepseek', 'http'].includes(webProvider))
    throw configError('WEB_SEARCH_PROVIDER 只能是 tavily、deepseek 或 http');
  if (!['deepseek', 'openai_compatible'].includes(modelProvider))
    throw configError('RESEARCH_MODEL_PROVIDER 只能是 deepseek 或 openai_compatible');
  const webKeyName =
    webProvider === 'tavily' && !configured(env.WEB_SEARCH_API_KEY)
      ? 'TAVILY_API_KEY'
      : 'WEB_SEARCH_API_KEY';
  const modelKeyName =
    modelProvider === 'deepseek' && !configured(env.RESEARCH_MODEL_API_KEY)
      ? 'DEEPSEEK_API_KEY'
      : 'RESEARCH_MODEL_API_KEY';
  const modelBase =
    env.RESEARCH_MODEL_BASE_URL?.trim() ||
    (modelProvider === 'deepseek' ? 'https://api.deepseek.com' : '');
  const webBase =
    env.WEB_SEARCH_BASE_URL?.trim() ||
    (webProvider === 'tavily'
      ? 'https://api.tavily.com'
      : webProvider === 'deepseek'
        ? 'https://api.deepseek.com'
        : '');
  const reasoningEffort = env.RESEARCH_MODEL_REASONING_EFFORT?.trim() || 'none';
  if (!['none', 'low', 'high', 'max'].includes(reasoningEffort))
    throw configError('研究推理强度只能是 none、low、high 或 max');
  const defaultOutput =
    modelProvider === 'deepseek'
      ? ['high', 'max'].includes(reasoningEffort)
        ? 48000
        : reasoningEffort === 'low'
          ? 24000
          : 16000
      : 16000;
  const outputSetting = env.RESEARCH_MODEL_MAX_OUTPUT_TOKENS?.trim() || String(defaultOutput);
  const maxOutputTokens = Number(outputSetting);
  if (
    !/^\d+$/.test(outputSetting) ||
    !Number.isSafeInteger(maxOutputTokens) ||
    maxOutputTokens < 4096 ||
    maxOutputTokens > 65536
  )
    throw configError('研究模型输出上限必须是 4096–65536 的整数');
  return {
    web: {
      provider: webProvider,
      baseUrl: webBase ? providerBaseUrl(webBase, 'WEB_SEARCH_BASE_URL') : '',
      apiKey: env[webKeyName]?.trim() || '',
      requirements: [webKeyName, ...(webProvider === 'http' ? ['WEB_SEARCH_BASE_URL'] : [])],
    },
    model: {
      provider: modelProvider,
      baseUrl: modelBase ? providerBaseUrl(modelBase, 'RESEARCH_MODEL_BASE_URL') : '',
      apiKey: env[modelKeyName]?.trim() || '',
      reasoningEffort,
      maxOutputTokens,
      timeoutMs: modelProvider === 'deepseek' && reasoningEffort !== 'none' ? 480000 : 180000,
      model:
        env.RESEARCH_MODEL_MODEL?.trim() ||
        (modelProvider === 'deepseek' ? env.DEEPSEEK_MODEL?.trim() || 'deepseek-flash' : ''),
      requirements: [
        modelKeyName,
        ...(modelProvider === 'openai_compatible'
          ? ['RESEARCH_MODEL_BASE_URL', 'RESEARCH_MODEL_MODEL']
          : []),
      ],
    },
  };
}

export function acquisitionConfig(env = {}) {
  const research = researchProviderConfig(env);
  const requirements = [...research.web.requirements, ...research.model.requirements];
  const missing = requirements.filter((name) => !configured(env[name]));
  return {
    provider: 'native',
    webSearchProvider: research.web.provider,
    researchModelProvider: research.model.provider,
    nativeReady: missing.length === 0,
    requirements,
    missing,
  };
}

function transportCategory(error, signal, fallback) {
  const code = error?.cause?.code || error?.code;
  if (
    error?.name === 'TimeoutError' ||
    signal?.reason?.name === 'TimeoutError' ||
    [
      'ETIMEDOUT',
      'UND_ERR_CONNECT_TIMEOUT',
      'UND_ERR_HEADERS_TIMEOUT',
      'UND_ERR_BODY_TIMEOUT',
    ].includes(code)
  )
    return 'timeout';
  if (['ECONNRESET', 'EPIPE', 'UND_ERR_SOCKET', 'ECONNREFUSED'].includes(code))
    return 'connection_interrupted';
  return fallback;
}

export async function platformJson(fetchImpl, url, options, service, onHeaders) {
  const signal = options.signal || AbortSignal.timeout(30000);
  let response;
  try {
    response = await fetchImpl(url, {
      ...options,
      redirect: 'error',
      signal,
    });
  } catch (error) {
    throw Object.assign(new Error(service + '连接中断或超时'), {
      status: 502,
      category: transportCategory(error, signal, 'transport_unknown'),
    });
  }
  const requestId = response.headers?.get('x-request-id') || response.headers?.get('request-id');
  const diagnostics = {
    upstreamStatus: response.status,
    ...(/^[\w.:/-]{1,160}$/.test(requestId || '') ? { upstreamRequestId: requestId } : {}),
  };
  onHeaders?.(diagnostics);
  if (!response.ok) {
    const body = service === '飞书' ? await response.json().catch(() => null) : null;
    const remoteCode = Number.isSafeInteger(body?.code) ? body.code : undefined;
    const retry = response.status === 429 ? response.headers.get('Retry-After') : null;
    const retryAfterMs =
      retry === null
        ? undefined
        : /^\d+$/.test(retry)
          ? Number(retry) * 1000
          : Date.parse(retry) - Date.now();
    const detail = remoteCode === undefined ? '' : '，代码 ' + remoteCode;
    throw Object.assign(new Error(service + '请求失败（HTTP ' + response.status + detail + '）'), {
      ...(remoteCode === undefined ? {} : { remoteCode }),
      status: 502,
      ...diagnostics,
      ...(Number.isFinite(retryAfterMs) ? { retryAfterMs: Math.max(0, retryAfterMs) } : {}),
    });
  }
  try {
    return await response.json();
  } catch (error) {
    throw Object.assign(new Error(service + '返回格式异常'), {
      status: 502,
      ...diagnostics,
      category: transportCategory(error, signal, 'response_unreadable'),
    });
  }
}
