import { createHash } from 'node:crypto';
import { customerReplyText } from './communication-rounds.mjs';
import { replyAttachmentFilter } from './mail-knowledge.mjs';
import { MAX_REPLY_ATTACHMENTS, MAX_REPLY_ATTACHMENT_BYTES } from './mail-content.mjs';
import { mentionsApplicableValue } from './model-parameters.mjs';
import { materialVideoChoice, materialVideoChoices } from './material-video.mjs';
import { effectiveSupplierQuote } from './supplier-quote-revisions.mjs';
import {
  quoteMatchesModel,
  quoteTermsStatus,
  supplierQuotePictures,
  supplierQuoteRows,
} from './supplier-quote-review.mjs';
import {
  mentionsOtherSite,
  otherSitesInText,
  siteAllowsProduct,
} from '../src/domain/mail-site.mjs';

const hash = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const norm = (value = '') => value.normalize('NFKC').trim().toLowerCase();
const sameModel = (a, b) =>
  norm(a.model) === norm(b.model) && norm(a.configuration) === norm(b.configuration);
const priceField = /^(?:参考)?价(?:格)?$|^(?:reference )?price$/iu;
const priceRequest =
  /价格|报价|询价|单价|多少钱|\b(?:prices?|cost|quotes?|quotations?|how much)\b/iu;
const relevantFields = ['参考价格', '币种', '单位', '配置', '起订量', '适用条件'];
const reasonMissing = '当前邮箱没有可核实的适用报价';
const reasonRemoved = '资料已取消勾选或当前无法访问';
const reasonChanged = '报价审核、金额或适用条件已变化';
const reasonPicture = '配图已换版、撤审或外发范围已变化';
const reasonVideo = '原片已换版、停用或取消外发权限';
const reasonRefused = '客户本次要求不附图片';
const reasonAmbiguous = '同一询价有多条报价，请核对原文并选择适用来源';
const reference = (prefix, ...keys) => prefix + hash(keys).slice(0, 40);
export const materialDraftError = (message) =>
  Object.assign(new Error(message), { status: 409, code: 'REPLY_POLICY_CHANGED' });

function canReadQuote(product, box, query) {
  return (
    !!product &&
    product.status !== 'archived' &&
    box?.knowledgeProductIds?.includes(product.id) &&
    (!(product.sourceUrl || product.brands?.length) || siteAllowsProduct(product, box, true)) &&
    !mentionsOtherSite(query, box)
  );
}

function quoteItemsFor(knowledge, box, query, now) {
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai' }).format(now);
  const metadata = knowledge.db.prepare(
    "SELECT json_extract(metadata,'$.name') AS file, json_extract(metadata,'$.supplier') AS supplier FROM product_documents WHERE id=?",
  );
  return knowledge
    .replyProducts(box, day)
    .filter(
      (p) =>
        canReadQuote(p, box, query) &&
        (p.quoteReviewSet ||
          p.quoteRevisionSet ||
          knowledge.db
            .prepare(
              "SELECT json_type(extraction,'$.quoteRegions') AS regions FROM product_documents WHERE id=?",
            )
            .get(p.documentIds?.[0])?.regions),
    )
    .map((product) => {
      const { rows, blockedRows } = effectiveSupplierQuote(knowledge.db, product, {
        query,
        pictures: false,
      });
      const current = product.documentIds[0];
      const existing = new Set(
        rows.concat(blockedRows).map((r) => JSON.stringify([r.documentId, r.row.key])),
      );
      const pending = supplierQuoteRows(knowledge.db, product, current, { query })
        .filter((row) => !existing.has(JSON.stringify([current, row.key])))
        .map((row) => ({
          row,
          documentId: current,
          version: product.version,
          reason: row.issues.join('；') || '报价待审核',
        }));
      const matched = [...rows, ...blockedRows, ...pending].filter(({ row }) =>
        mentionsApplicableValue(query, row.model),
      );
      const labels = new Map(
        [...new Set(matched.map((item) => item.documentId))].map((id) => [id, metadata.get(id)]),
      );
      return {
        product,
        rows: matched.map((item) => ({ ...item, ...labels.get(item.documentId) })),
      };
    });
}

function quoteEvidence(product, { row, documentId, version, file, supplier, reason }, query) {
  const fields = row.cells
    .filter((c) => relevantFields.includes(c.field))
    .map(({ field, value, raw, sourceRef, originalRef, edit }) => ({
      field,
      value,
      raw,
      sourceRef,
      originalRef,
      ...(edit && { edited: true }),
    }));
  const configurationFits = quoteMatchesModel(row, query);
  const terms = quoteTermsStatus(row, query);
  return {
    id: reference('quote_', product.id, documentId, version, row.key, row.fingerprint),
    kind: 'quote',
    key: row.key,
    productId: product.id,
    documentId,
    version,
    file,
    supplier,
    conflictRefs: row.cells[0].quote?.conflicts?.map(({ ref }) => ref),
    sheet: row.sheet,
    ref: fields.find((c) => priceField.test(c.field))?.sourceRef || row.cells[0].sourceRef,
    model: row.model,
    configuration: row.configuration,
    fields,
    fingerprint: hash(fields.map(({ field, value, raw }) => [field, value, raw])),
    status: !reason && configurationFits && terms === 'match' ? 'candidate' : 'blocked',
    undecidedSource: !reason && configurationFits && terms === 'unknown',
    reason:
      reason ||
      (!configurationFits
        ? '待核对完整型号和配置'
        : terms === 'unknown'
          ? '待核对数量或其他适用条件'
          : terms === 'excluded'
            ? '询价超出该行适用条件'
            : ''),
  };
}

function bindingMatches(record, binding, quote) {
  return record.documentId === quote.documentId
    ? binding.key === quote.key
    : sameModel(binding, quote);
}

function pictureEvidence(product, record, quote) {
  const { documentId, version, file, picture } = record;
  return {
    id: reference('material_', product.id, documentId, version, picture.reviewKey, picture.sha),
    kind: 'picture',
    key: picture.reviewKey,
    productId: product.id,
    documentId,
    version,
    file,
    sheet: picture.sheet,
    ref: picture.source || picture.range || '',
    range: picture.range,
    assetId: picture.assetId,
    model: quote.model,
    configuration: quote.configuration,
    purpose: picture.purpose,
    name:
      quote.model +
      (picture.purpose === 'main' ? '' : picture.label ? '-' + picture.label : '-附图') +
      '.jpg',
    fingerprint: hash([
      picture.sha,
      picture.purpose,
      picture.bindings.map(({ model, configuration }) => [norm(model), norm(configuration)]).sort(),
    ]),
    status: 'used',
  };
}

function pictureOptions(knowledge, products, row) {
  const entry = products.find(({ product }) => product.id === row?.productId);
  if (!entry) return [];
  const { product, rows } = entry;
  const effective = effectiveSupplierQuote(knowledge.db, product, { rows: false });
  return effective.pictures.flatMap((record) => {
    const { picture } = record;
    if (
      !picture.assetId ||
      !picture.allowAttachment ||
      !['main', 'detail', 'shared'].includes(picture.purpose) ||
      !picture.bindings.some((binding) => bindingMatches(record, binding, row))
    )
      return [];
    // Row keys are local to an original. Across versions only an unambiguous model/configuration can bind.
    if (
      record.documentId !== row.documentId &&
      rows.filter((r) => r.documentId === row.documentId && sameModel(r.row, row)).length !== 1
    )
      return [];
    return [pictureEvidence(product, record, row)];
  });
}

function blockedPictures(knowledge, products, quote) {
  const product = products.find((p) => p.product.id === quote.productId)?.product;
  if (!product) return [];
  const effective = effectiveSupplierQuote(knowledge.db, product, { rows: false });
  const blocked = effective.blockedPictures.filter(({ picture, documentId }) =>
    picture.bindings.some((binding) => bindingMatches({ documentId }, binding, quote)),
  );
  const activeId = product.documentIds[0];
  const pending = supplierQuotePictures(knowledge.db, product, activeId)
    .filter(
      (p) =>
        p.purpose === 'pending' &&
        (p.candidates || []).some((b) => bindingMatches({ documentId: activeId }, b, quote)),
    )
    .map((picture) => ({
      documentId: activeId,
      version: product.version,
      file: product.name,
      picture,
      reason: '配图归属或外发资格待核对',
    }));
  return [...blocked, ...pending].map((record) => ({
    ...pictureEvidence(product, record, quote),
    status: 'blocked',
    reason: record.reason,
  }));
}

export function supplierDraftContext(knowledge, box, query, now, sources = [], explicitId = '') {
  const products = quoteItemsFor(knowledge, box, query, now);
  const quotes = products.flatMap(({ product, rows }) =>
    rows.map((entry) => quoteEvidence(product, entry, query)),
  );
  const applicable = quotes.filter((item) => item.status === 'candidate');
  const models = new Set(
    quotes
      .filter((item) => mentionsApplicableValue(query, item.model))
      .map((item) => norm(item.model)),
  );
  const hasRequest = priceRequest.test(query);
  const legacyPrice = sources.some(
    (source) =>
      priceField.test(source.field || '') &&
      source.documentId &&
      !quotes.some((q) => q.productId === source.productId),
  );
  const useQuote = hasRequest && (quotes.length > 0 || !legacyPrice);
  const ambiguous =
    models.size === 1 &&
    (applicable.length > 1 ||
      applicable.some((candidate) =>
        quotes.some(
          (item) =>
            item.productId !== candidate.productId &&
            sameModel(item, candidate) &&
            item.undecidedSource,
        ),
      ));

  if (explicitId && (!useQuote || !ambiguous || !applicable.some((item) => item.id === explicitId)))
    throw materialDraftError('所选报价已变化或不再适用，请重新核对候选');
  const chosen =
    models.size === 1
      ? explicitId
        ? applicable.find((item) => item.id === explicitId)
        : applicable.length === 1 && !ambiguous
          ? applicable[0]
          : null
      : null;
  const known = quotes.filter((item) => quoteMatchesModel(item, query));
  // A photo can remain independently usable when its sole model/configuration is clear.
  const base = chosen || (known.length === 1 && models.size === 1 ? known[0] : undefined);
  const filter = replyAttachmentFilter(query);
  const pictures = base && filter('image/jpeg') ? pictureOptions(knowledge, products, base) : [];
  const blocked = base && filter('image/jpeg') ? blockedPictures(knowledge, products, base) : [];
  const reason = !useQuote
    ? ''
    : ambiguous && !chosen
      ? reasonAmbiguous
      : chosen
        ? '标准报价已按本邮箱资料核实'
        : quotes.length
          ? '请核对报价所需的型号、配置、数量或适用条件'
          : reasonMissing;
  return {
    useQuote,
    hasSupplier: quotes.length > 0,
    chosen,
    ambiguous,
    base,
    reason,
    pictures,
    explicitId,
    items: [
      ...(useQuote
        ? quotes.map((q) => ({
            ...q,
            status: q.id === chosen?.id ? 'used' : q.status,
            selectable: ambiguous && q.status === 'candidate',
          }))
        : []),
      ...blocked,
    ],
    photoNote: quotes.length && !filter('image/jpeg') ? reasonRefused : '',
  };
}

export function supplierQuoteBody(quote, question, hasCandidates, facts = []) {
  const zh = /\p{Script=Han}/u.test(question);
  const hello = zh ? '您好，感谢您的询价。' : 'Hello, thank you for your enquiry.';
  const approvedFacts = facts
    .map((p) => [p.item, p.field, p.value, p.conditions].filter(Boolean).join(' · '))
    .join('\n');
  if (!quote)
    return [
      hello,
      approvedFacts,
      hasCandidates
        ? zh
          ? '请确认完整型号、配置、订购数量和适用条件。我会核对适用报价后回复您。'
          : 'Could you confirm the full model number, configuration, order quantity and applicable requirements? I will check the applicable quotation and get back to you.'
        : zh
          ? '请提供完整型号、所需配置和订购数量，我核实后会回复报价。'
          : 'Please share the full model number, configuration and order quantity so I can check the applicable quotation for you.',
    ]
      .filter(Boolean)
      .join('\n\n');
  const value = (field) => quote.fields.find((c) => c.field === field)?.value || '';
  const model = [quote.model, quote.configuration].filter(Boolean).join(' ');
  const unit = value('单位');
  const minimum = value('起订量');
  const quantity = /^\d+(?:\.\d+)?$/u.test(minimum) ? minimum + ' ' + unit : minimum;
  const price = value('币种') + ' ' + value('参考价格') + (zh ? '/' : ' per ') + unit;
  const amount = zh
    ? model + '的参考价为 ' + price + '。'
    : 'The reference price for ' + model + ' is ' + price + '.';
  const moq = quantity
    ? zh
      ? '起订量为 ' + quantity + '。'
      : 'The minimum order is ' + quantity + '.'
    : '';
  return [
    hello,
    [amount, moq, value('适用条件')].filter(Boolean).join(zh ? '' : ' '),
    approvedFacts,
    zh
      ? '如需继续，请告诉我您的交付要求。'
      : 'Please let me know your delivery requirements if you would like to proceed.',
  ]
    .filter(Boolean)
    .join('\n\n');
}

function videoEvidence(choice) {
  return {
    ...choice,
    id: reference('material_', choice.productId, choice.documentId, choice.version),
    kind: 'video',
    file: choice.name,
    status: 'used',
  };
}

export function materialDraftAttachment(knowledge, item) {
  if (item.kind === 'picture')
    return {
      ...knowledge.documents.photos.attachment(item.assetId, item.model),
      id: item.id,
      name: item.name,
    };
  const original = knowledge.documents.get(item.productId, item.documentId);
  return {
    id: item.id,
    name: item.name,
    contentType: original.contentType,
    size: original.bytes.length,
    contentBase64: original.bytes.toString('base64'),
  };
}

const materialPageSize = 20;
function attachmentScope(draft) {
  const attachments = draft?.attachments || [];
  return {
    bytes: MAX_REPLY_ATTACHMENT_BYTES - attachments.reduce((sum, file) => sum + file.size, 0),
    full: attachments.length >= MAX_REPLY_ATTACHMENTS,
    ids: new Set(attachments.map(({ id }) => id)),
    documents: (draft?.materials?.attachments || [])
      .filter((item) => item.kind === 'video')
      .map((item) => item.documentId),
  };
}

function pictureChoices(knowledge, ctx, scope) {
  return (ctx?.pictures || [])
    .filter((picture) => picture.purpose !== 'main' && !scope.ids.has(picture.id))
    .flatMap((picture) => {
      const size = knowledge.db
        .prepare('SELECT length(jpeg) AS size FROM workbook_image_assets WHERE id=? AND active=1')
        .get(picture.assetId)?.size;
      return size && size <= scope.bytes ? [{ ...picture, size, contentType: 'image/jpeg' }] : [];
    });
}

export function materialDraftOptions(knowledge, box, ctx, draft, query, { page, search }) {
  const scope = attachmentScope(draft);
  const pageSize = materialPageSize;
  if (!knowledge || !query || scope.full) return { choices: [], total: 0, page, pageSize };
  const offset = (page - 1) * pageSize;
  const extras = pictureChoices(knowledge, ctx, scope).filter(
    (picture) => !search || norm(picture.name).includes(norm(search)),
  );
  const pictures = extras.slice(offset, offset + pageSize);
  const videos = replyAttachmentFilter(query)('video/mp4')
    ? materialVideoChoices(knowledge, box, {
        bytes: scope.bytes,
        used: scope.documents,
        limit: pageSize - pictures.length,
        offset: Math.max(0, offset - extras.length),
        query: search,
      })
    : { items: [], total: 0 };
  return {
    choices: [...pictures, ...videos.items.map(videoEvidence)],
    total: extras.length + videos.total,
    page,
    pageSize,
  };
}

export function materialDraftOption(
  knowledge,
  box,
  ctx,
  draft,
  query,
  { choiceId, productId, documentId },
) {
  const scope = attachmentScope(draft);
  if (!knowledge || !query || scope.full || scope.ids.has(choiceId)) return;
  if (documentId !== undefined) {
    if (!replyAttachmentFilter(query)('video/mp4') || scope.documents.includes(documentId)) return;
    const selected = materialVideoChoice(knowledge, box, productId, documentId, scope.bytes);
    const video = selected && videoEvidence(selected);
    return video?.id === choiceId ? video : undefined;
  }
  return pictureChoices(knowledge, ctx, scope).find((picture) => picture.id === choiceId);
}

export function materialReplyQuery(detail, source) {
  const mail = detail.messages.find((m) => m.id === source && m.direction === 'inbound');
  return mail
    ? [mail.subject, customerReplyText({ body: mail.bodyText }).slice(0, 4000)].join(' ')
    : '';
}

function redact(item, reason) {
  return {
    id: item.id,
    kind: item.kind,
    status: 'stale',
    reason,
    restricted: true,
    used: item.used,
  };
}

export function reviewDraftFacts(knowledge, box, provenance, query, now) {
  const sources = provenance?.sources || [];
  const isFact = (source) =>
    source.productId &&
    source.documentId &&
    !source.attachmentOnly &&
    /\.(?:pdf|docx|txt|md|markdown|jpe?g|png|webp|gif|bmp|tiff?)$/iu.test(source.file || '');
  if (!sources.some(isFact)) return { sources, stale: [] };
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai' }).format(now);
  const sites = box ? otherSitesInText(query, box) : [];
  const products = new Map(
    (knowledge && box ? knowledge.replyProducts(box, day) : [])
      .filter(
        (product) =>
          !sites.length || sites.some((website) => siteAllowsProduct(product, { website }, true)),
      )
      .map((product) => [product.id, product]),
  );
  const stale = [];
  const visible = sources.filter((source) => {
    if (!isFact(source)) return true;
    const product = products.get(source.productId);
    const authorized = product?.documentIds?.includes(source.documentId);
    const current =
      authorized &&
      (source.parameter
        ? product.parameterSet &&
          knowledge.documents
            .parameterRecords(product.parameterSet)
            .some(
              (entry) =>
                entry.key === source.key &&
                entry.documentId === source.documentId &&
                ['item', 'field', 'value', 'conditions', 'ref', 'quote'].every(
                  (field) => entry[field] === source[field],
                ) &&
                hash(entry.evidence || []) === hash(source.evidence || []),
            )
        : product.sourceFacts?.some(
            (fact) =>
              fact.documentId === source.documentId &&
              fact.location === source.ref &&
              fact.text === source.value,
          ));
    if (current) return true;
    stale.push(
      redact(
        {
          id: reference(
            'fact_',
            source.productId,
            source.documentId,
            source.key || source.ref,
            source.value,
          ),
          kind: 'fact',
          used: true,
        },
        authorized ? '已审核事实或其原文已变化' : reasonRemoved,
      ),
    );
    return false;
  });
  return { sources: visible, stale };
}

export function materialReview(knowledge, box, draft, query, now) {
  if (!draft.materials) return undefined;
  const { items = [], attachments = [], reason, explicitId, photoNote } = draft.materials;
  const saved = [...items, ...attachments];
  const baseline =
    knowledge && box && saved.some((item) => item.kind !== 'video')
      ? supplierDraftContext(knowledge, box, query, now)
      : null;
  const oldChoice = explicitId && items.find((item) => item.status === 'used');
  const matches =
    oldChoice &&
    baseline?.items.filter(
      (item) =>
        item.selectable &&
        item.productId === oldChoice.productId &&
        sameModel(item, oldChoice) &&
        item.fingerprint === oldChoice.fingerprint,
    );
  const ctx =
    matches?.length === 1
      ? supplierDraftContext(knowledge, box, query, now, [], matches[0].id)
      : baseline;
  return {
    reason,
    photoNote,
    items: saved.map((item) => {
      if (item.status === 'used') item = { ...item, used: true };
      if (item.kind === 'video') {
        const active =
          knowledge && materialVideoChoice(knowledge, box, item.productId, item.documentId);
        if (!active) return redact(item, reasonVideo);
        return active.version === item.version
          ? item
          : { ...item, status: 'stale', reason: reasonVideo };
      }
      if (!knowledge || !canReadQuote(knowledge.get(item.productId), box, query))
        return redact(item, reasonRemoved);
      if (item.status === 'blocked') return item;
      if (item.kind === 'picture') {
        const current = ctx?.pictures.find(
          (p) =>
            p.productId === item.productId &&
            sameModel(p, item) &&
            p.fingerprint === item.fingerprint,
        );
        if (current) return item;
        const product = knowledge.get(item.productId);
        const documentId = product.documentIds?.[0];
        const file = knowledge.db
          .prepare(
            "SELECT json_extract(metadata,'$.name') AS file FROM product_documents WHERE id=?",
          )
          .get(documentId)?.file;
        const alternatives = supplierQuotePictures(knowledge.db, product, documentId)
          .filter(
            (p) =>
              p.assetId &&
              (p.bindings.length ? p.bindings : p.candidates || []).some((binding) =>
                sameModel(binding, item),
              ) &&
              (documentId !== item.documentId || p.reviewKey !== item.key),
          )
          .map((picture) => ({
            ...pictureEvidence(
              product,
              { documentId, version: product.version, file, picture },
              item,
            ),
            status: 'blocked',
            reason: picture.purpose === 'pending' ? '新版配图待核对' : '现行配图',
          }));
        return { ...item, status: 'stale', reason: reasonPicture, alternatives };
      }
      const alternatives = ctx?.items.filter(
        (p) => p.kind === 'quote' && p.productId === item.productId && sameModel(p, item),
      );
      const effective =
        alternatives?.filter((p) => p.status === 'candidate' || p.status === 'used') || [];
      const same = effective.filter((p) => p.fingerprint === item.fingerprint);
      const current = ctx?.items.find((p) => p.kind === 'quote' && p.status === 'used');
      if (same.length === 1 && (item.status !== 'used' || current?.id === same[0].id))
        return {
          ...item,
          ...(item.selectable && { id: same[0].id, selectable: same[0].selectable }),
        };
      return {
        ...item,
        status: 'stale',
        selectable: false,
        reason: alternatives?.find((a) => a.reason)?.reason || reasonChanged,
        alternatives,
      };
    }),
  };
}
