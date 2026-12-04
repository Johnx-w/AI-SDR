import { createHmac, timingSafeEqual } from 'node:crypto';

export const whatsappError = (status, message) => Object.assign(new Error(message), { status });
export const graphId = (v) => typeof v === 'string' && /^\d{1,40}$/.test(v);
export const phoneDigits = (v) => {
  if (typeof v !== 'string') return '';
  const digits = v.replace(/[+ ()-]/gu, '');
  return /^\d{6,15}$/.test(digits) ? digits : '';
};
const userId = (v) =>
  typeof v === 'string' && /^[A-Z]{2}\.(?:ENT\.)?\w{1,128}$/u.test(v) ? v : '';
export const messageId = (v) => typeof v === 'string' && /^wamid\.[\w+/=-]{1,300}$/.test(v);
const eventTime = (v) => {
  const n = Number(v) * 1000;
  return Number.isSafeInteger(n) && n > 0 && n < 8640000000000000 ? n : 0;
};
export const sameSecret = (a, b) =>
  typeof a === 'string' &&
  typeof b === 'string' &&
  Buffer.byteLength(a) === Buffer.byteLength(b) &&
  timingSafeEqual(Buffer.from(a), Buffer.from(b));
export const validSignature = (body, signature, secret) =>
  sameSecret(signature, 'sha256=' + createHmac('sha256', secret).update(body).digest('hex'));
export const validGraphVersion = (v) => /^v\d{2}\.0$/.test(v);

export function whatsappApi(env, fetchImpl) {
  const version = env.SOCIAL_META_API_VERSION || 'v27.0';
  const base = 'https://graph.facebook.com/' + version + '/';
  async function call(path, token, { query = {}, body, method = body ? 'POST' : 'GET' } = {}) {
    const url = new URL(path, base);
    url.search = new URLSearchParams(query);
    let response;
    try {
      response = await fetchImpl(url, {
        method,
        redirect: 'error',
        signal: AbortSignal.timeout(12000),
        headers: {
          ...(token && { Authorization: 'Bearer ' + token }),
          ...(body && { 'Content-Type': 'application/json' }),
        },
        body: body && JSON.stringify(body),
      });
    } catch {
      throw Object.assign(whatsappError(502, 'Meta 请求超时或连接中断，请核对收发记录'), {
        uncertain: true,
      });
    }
    const value = await response.json().catch(() => null);
    if (response.ok && value && !value.error) return value;
    const code = value?.error?.code;
    const authorization = code === 190 || code === 10 || code === 200 || response.status === 401;
    throw Object.assign(
      whatsappError(
        502,
        authorization
          ? 'Meta 授权无效或权限不足，请重新授权'
          : code === 131047
            ? 'Meta 的 24 小时回复窗口已结束，请在手机端处理'
            : 'Meta 拒绝了请求，请检查号码状态及 WhatsApp 权限',
      ),
      { authorization, uncertain: response.status >= 500 || !value?.error },
    );
  }

  return {
    async media(phone, token, id) {
      const info = await call(id, token, { query: { phone_number_id: phone } });
      const url = new URL(info.url);
      if (url.origin !== 'https://lookaside.fbsbx.com') throw whatsappError(502, '媒体地址无效');
      const response = await fetchImpl(url, {
        headers: { Authorization: 'Bearer ' + token },
        redirect: 'error',
        signal: AbortSignal.timeout(60000),
      });
      if (!response.ok || !response.body) throw whatsappError(502, '附件下载失败');
      return response.body;
    },
    async agentEligibility(phone, token) {
      let response;
      try {
        response = await fetchImpl('https://api.facebook.com/' + phone + '/agent_eligibility', {
          method: 'GET',
          redirect: 'error',
          signal: AbortSignal.timeout(12000),
          headers: { Authorization: 'Bearer ' + token, 'X-API-Version': '2.0.0' },
        });
      } catch {
        throw whatsappError(502, '暂时无法连接 Meta 资格接口，请重试');
      }
      const value = await response.json().catch(() => null);
      if (!response.ok || typeof value?.is_eligible !== 'boolean') {
        const reason = [401, 403].includes(response.status)
          ? '请检查 Meta 系统用户令牌及消息权限'
          : '请稍后重试或在 WhatsApp Manager 核对号码';
        throw whatsappError(502, 'Meta 资格查询未完成，' + reason);
      }
      return {
        eligible: value.is_eligible,
        reason: value.is_eligible ? '' : String(value.ineligibility_reason || '').slice(0, 500),
      };
    },
    async verify(waba, phone, token) {
      const debug = await call(
        'debug_token',
        env.SOCIAL_WHATSAPP_APP_ID + '|' + env.SOCIAL_WHATSAPP_APP_SECRET,
        { query: { input_token: token } },
      );
      if (
        debug.data?.is_valid !== true ||
        String(debug.data.app_id) !== env.SOCIAL_WHATSAPP_APP_ID ||
        !['whatsapp_business_management', 'whatsapp_business_messaging'].every((scope) =>
          debug.data.scopes?.includes(scope),
        )
      )
        throw whatsappError(
          400,
          '请使用当前 Meta App 的有效令牌，并授予 WhatsApp 管理和消息权限。',
        );
      let after;
      for (let page = 0; page < 20; page++) {
        const { data, paging } = await call(waba + '/phone_numbers', token, {
          query: {
            fields: 'id,display_phone_number,verified_name',
            limit: '100',
            ...(after && { after }),
          },
        });
        const item = Array.isArray(data) && data.find((row) => row?.id === phone);
        if (item) {
          const status = await call(phone, token, {
            query: { fields: 'is_on_biz_app,platform_type,status' },
          });
          const display = phoneDigits(item.display_phone_number);
          if (status.platform_type !== 'CLOUD_API' || status.status !== 'CONNECTED' || !display)
            throw whatsappError(
              409,
              'Meta 尚未确认该号码已接入 Cloud API。请在 WhatsApp Manager 核对状态。',
            );
          return {
            id: phone,
            waba,
            display: '+' + display,
            name: String(item.verified_name || '+' + display).slice(0, 60),
            coexistence: status.is_on_biz_app === true,
            token,
          };
        }
        const next = paging?.next && paging.cursors?.after;
        if (typeof next !== 'string' || next === after) break;
        after = next;
      }
      throw whatsappError(400, '该授权下未找到此电话号码，请核对 WhatsApp 商业账号和电话号码 ID。');
    },
    async subscribe(waba, token) {
      const result = await call(waba + '/subscribed_apps', token, { method: 'POST' });
      if (result.success !== true) throw whatsappError(502, 'Meta 尚未确认 Webhook 订阅');
    },
    async send({ phone, token, customer, bsuid, body, replyTo, clientId }) {
      const result = await call(phone + '/messages', token, {
        body: {
          messaging_product: 'whatsapp',
          recipient_type: 'individual',
          ...(bsuid ? { recipient: bsuid } : { to: customer }),
          type: 'text',
          text: { body, preview_url: false },
          ...(replyTo && { context: { message_id: replyTo } }),
          biz_opaque_callback_data: clientId,
        },
      });
      const id = result.messages?.[0]?.id;
      if (!messageId(id))
        throw Object.assign(whatsappError(502, 'Meta 未返回有效的消息编号，请核对收发记录'), {
          uncertain: true,
        });
      return id;
    },
  };
}

export function whatsappEvent(value, raw, outgoing) {
  if (!messageId(raw?.id) || typeof raw.type !== 'string' || raw.group_id) return;
  const number = phoneDigits(outgoing ? raw.to : raw.from);
  const id = userId(outgoing ? raw.to_user_id : raw.from_user_id);
  if (!number && !id) return;
  const contact =
    Array.isArray(value.contacts) &&
    value.contacts.find(
      (entry) => (id && entry?.user_id === id) || (number && phoneDigits(entry?.wa_id) === number),
    );
  const bsuid = id || userId(contact?.user_id);
  const customer = number || phoneDigits(contact?.wa_id);
  const name = String(contact?.profile?.name || contact?.profile?.username || '').slice(0, 150);
  const type = raw.type;
  const field = raw[type];
  const target = ['edit', 'revoke'].includes(type)
    ? (field?.original_message_id ?? field?.message_id ?? raw.context?.id)
    : raw.context?.id;
  const edited = field?.message;
  const body = String(
    type === 'text'
      ? field?.body || ''
      : type === 'edit'
        ? edited?.text?.body || edited?.[edited.type]?.caption || field?.text?.body || ''
        : field?.caption || '',
  ).slice(0, 4096);
  const time = eventTime(raw.timestamp);
  if (!time) return;
  return {
    ...(graphId(field?.id) &&
      !field.view_once &&
      !raw.view_once && {
        media: {
          mime: field.mime_type,
          name: field.filename,
          source: { id: field.id },
          hash: field.sha256,
        },
      }),
    provider: raw.id,
    customer,
    bsuid,
    name,
    type: field?.view_once || raw.view_once ? 'view_once' : type,
    time,
    target: messageId(target) ? target : null,
    body,
  };
}
