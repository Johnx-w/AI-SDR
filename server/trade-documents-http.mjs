import { sameSecret } from './whatsapp-api.mjs';
import { workspaceUser } from './whatsapp-store.mjs';
import { tradeDocumentError as fault } from './trade-documents.mjs';
import { renderTradeDocumentPdf, renderTradeDocumentPage } from './trade-document-pdf.mjs';
import { hasPagedTradePreview } from './trade-document-paper.mjs';
import { handleTradeImports } from './trade-document-imports.mjs';
import { handleTradeExcel } from './trade-document-excel.mjs';
import { officialKey } from './deepseek-materials.mjs';

export const tradeDocumentRoot = '/api/v1/trade-documents';
const names = (value) =>
  String(value || '')
    .split(',')
    .map((name) => name.trim())
    .filter(workspaceUser);

export function tradeDocumentViewer(env, request) {
  const staff = names(env.TRADE_DOCUMENT_USERS);
  const admins = names(env.TRADE_DOCUMENT_ADMIN_USERS);
  if (!env.SOCIAL_GATEWAY_TOKEN || !admins.length)
    throw fault(503, '单据平台的工作区权限尚未配置，请联系管理员');
  const name = request.headers['x-shadeflow-user'];
  if (
    !workspaceUser(name) ||
    !sameSecret(request.headers['x-shadeflow-gateway'], env.SOCIAL_GATEWAY_TOKEN)
  )
    throw fault(401, '请通过工作区网关登录单据平台');
  const admin = admins.includes(name);
  if (!admin && !staff.includes(name)) throw fault(403, '当前账号没有单据平台权限');
  return { name, admin };
}

export async function handleTradeDocuments({
  env,
  request,
  response,
  url,
  getDocuments,
  readJson,
  json,
  getEnv,
  fetchImpl,
  knowledge,
}) {
  const viewer = tradeDocumentViewer(env, request);
  const documents = getDocuments();
  const path = url.pathname.slice(tradeDocumentRoot.length);
  const method = request.method;
  const reply = (value) => json(response, 200, value);
  const body = () => readJson(request, 1024 * 1024);
  if (path === '/imports' || path.startsWith('/imports/') || /\/excel(?:\/export)?$/.test(path)) {
    const currentEnv = getEnv();
    let officialKeyAvailable = false;
    try {
      officialKey(currentEnv);
      officialKeyAvailable = true;
    } catch {}
    const input = {
      path,
      method,
      viewer,
      documents,
      request,
      response,
      url,
      readJson,
      reply,
      services: { env: currentEnv, fetchImpl, knowledge, officialKeyAvailable },
    };
    return path.startsWith('/imports') ? handleTradeImports(input) : handleTradeExcel(input);
  }
  if (method === 'GET' && !path) return reply(documents.list(viewer, url.searchParams));
  if (method === 'POST' && !path)
    return json(response, 201, { document: documents.create(viewer, await body()) });
  if (path === '/settings' && method === 'GET') return reply(documents.settings(viewer));
  if (path === '/settings' && method === 'PUT')
    return reply(await documents.saveSettings(viewer, await readJson(request, 12 * 1024 * 1024)));
  const preview = path.match(/^\/(?:([a-f0-9-]{36})\/)?pdf-preview$/);
  if (preview) {
    const id = preview[1];
    const page = Number(url.searchParams.get('page') || 1);
    if (!Number.isSafeInteger(page) || page < 1) throw fault(400, '单据预览页码无效');
    if (!(id && method === 'GET') && method !== 'POST') throw fault(405, '此单据预览操作不支持');
    const draft = method === 'POST';
    const doc = draft
      ? documents.previewDraft(viewer, await body(), id)
      : documents.read(viewer, id);
    if (!hasPagedTradePreview(doc.type)) throw fault(400, '此单据请使用原有预览');
    const stored = !draft && documents.storedPdf(id);
    if (!draft && doc.status === 'exported' && !stored)
      throw fault(503, '该版本的原始 PDF 暂时不可用');
    try {
      return reply(await renderTradeDocumentPage(doc, page, stored));
    } catch (error) {
      console.error('单据版式预览生成失败', error.message);
      throw fault(503, '单据预览暂时无法生成，请稍后重试');
    }
  }
  const match = path.match(
    /^\/([a-f0-9-]{36})(?:\/(revision|convert|submit-approval|approve|reject|link-customer|pdf))?$/,
  );
  if (!match) throw fault(404, '单据接口不存在');
  const [, id, action] = match;
  if (method === 'GET' && !action) return reply({ document: documents.read(viewer, id) });
  if (method === 'PATCH' && !action)
    return reply({ document: documents.edit(viewer, id, await body()) });
  if (method !== 'POST') throw fault(405, '不支持此单据操作');
  if (action === 'pdf') {
    const { doc, pdf } = await documents.exportPdf(viewer, id, async (value) => {
      try {
        return await renderTradeDocumentPdf(value);
      } catch (error) {
        console.error('单据 PDF 生成失败', error.message);
        throw fault(503, 'PDF 暂时无法生成，请重试此版本');
      }
    });
    const name = encodeURIComponent(doc.number.replace(/[\\/:*?"<>|]/g, '-') + '.pdf');
    response.writeHead(200, {
      'Content-Type': 'application/pdf',
      'Content-Disposition': "attachment; filename*=UTF-8''" + name,
      'Content-Length': pdf.length,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    return response.end(pdf);
  }
  const input = await body();
  if (!input || typeof input !== 'object' || Array.isArray(input))
    throw fault(400, '单据请求格式无效');
  if (action === 'revision') return reply({ document: documents.derive(viewer, id, {}) });
  if (action === 'convert') {
    if (typeof input.targetType !== 'string' || !input.targetType)
      throw fault(400, '请选择目标单据类型');
    return reply({ document: documents.derive(viewer, id, input) });
  }
  if (['submit-approval', 'approve', 'reject'].includes(action))
    return reply({ document: documents.approval(viewer, id, action, input) });
  if (action === 'link-customer') return reply({ document: documents.link(viewer, id, input) });
  throw fault(404, '单据操作不存在');
}
