import { createHash } from 'node:crypto';
import { mentionsApplicableValue } from './model-parameters.mjs';
import { supplierQuoteSource } from './supplier-workbooks.mjs';
import {
  loadQuoteRevision,
  sealQuoteRevision,
  revisionReviewEntries,
  recordRevisionDecision,
  revisionDecisionTargets,
  rowEvidence,
  pictureEvidence,
} from './supplier-quote-revisions.mjs';

const fail = (status, message) => Object.assign(new Error(message), { status });
const hash = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const cellRef = /^[A-Z]{1,3}[1-9]\d{0,4}$/u;
const amount = /^(?:\d+(?:\.\d*)?|\.\d+)$/u;
const fieldRoles = {
  参考价格: 'price',
  币种: 'currency',
  单位: 'unit',
  配置: 'configuration',
  起订量: 'minimum',
  适用条件: 'conditions',
};
const resolvedIssues = {
  price: ['缺少金额', '金额需要核对'],
  currency: ['缺少币种', '币种与表头或原行不一致'],
  unit: ['缺少计价单位', '计价单位与表头或原行不一致'],
  configuration: ['缺少区分重复型号的配置'],
  minimum: ['起订量需要核对'],
};
const uses = {
  main: '主图',
  detail: '附图',
  shared: '共用图',
  reference: '仅供查看',
  pending: '待核对',
};
const identityIssues = ['缺少完整型号列', '缺少区分重复型号的配置', '同型号的配置及价格条件重复'];
export const supplierPictureSheet = '@supplier-quote';
export const quoteRowKey = (sheet, number) => JSON.stringify([sheet, number]);
export const supplierPictureId = (document, key) => 'kbphoto_' + hash([document, key]);

export function initSupplierQuoteReviews(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS supplier_quote_review_sets(
    id TEXT PRIMARY KEY, document_id TEXT NOT NULL, data TEXT NOT NULL
  ) WITHOUT ROWID;`);
}

export function loadSupplierQuoteState(db, product, documentId, rowKeys) {
  if (rowKeys) {
    const records =
      rowKeys.length && product?.quoteReviewSet
        ? db
            .prepare(
              `SELECT approval.key,approval.value
        FROM supplier_quote_review_sets s, json_each(s.data,'$.rows') AS approval
        WHERE s.id=? AND s.document_id=? AND approval.key IN (SELECT value FROM json_each(?))`,
            )
            .all(product.quoteReviewSet, documentId, JSON.stringify(rowKeys))
        : [];
    return {
      rows: Object.fromEntries(records.map(({ key, value }) => [key, JSON.parse(value)])),
      pictures: {},
    };
  }
  const state =
    product?.quoteReviewSet &&
    db
      .prepare('SELECT data FROM supplier_quote_review_sets WHERE id=? AND document_id=?')
      .get(product.quoteReviewSet, documentId);
  return state ? JSON.parse(state.data) : { rows: {}, pictures: {} };
}

export function sealSupplierQuoteState(db, documentId, state) {
  if (!Object.keys(state.rows).length && !Object.keys(state.pictures).length) return undefined;
  const id = hash([documentId, state]);
  db.prepare('INSERT OR IGNORE INTO supplier_quote_review_sets VALUES(?,?,?)').run(
    id,
    documentId,
    JSON.stringify(state),
  );
  return id;
}

export function supplierQuoteRow(documentId, sheet, number, cells, product = {}, state = {}) {
  const quote = cells[0].quote;
  const key = quoteRowKey(sheet, number);
  const corrections = new Map(
    (product.cellEdits || [])
      .filter(
        (edit) =>
          edit.documentId === documentId &&
          edit.sheet === sheet &&
          Number(edit.ref.match(/\d+$/u)?.[0]) === number,
      )
      .map((edit) => [edit.ref, edit]),
  );
  const fields = {};
  const effective = cells.map((cell) => {
    const edit = corrections.get(cell.ref);
    const detail = {
      ...cell,
      sourceRef: edit?.sourceRef ?? cell.sourceRef ?? cell.ref,
      originalRef: cell.sourceRef ?? cell.ref,
      raw: cell.raw ?? cell.text ?? cell.value,
      candidate: cell.value,
      value: edit?.value ?? cell.value,
      ...(edit && { edit }),
    };
    fields[fieldRoles[cell.field] || cell.field] = detail;
    return detail;
  });
  const issues = quote.issues.filter(
    (issue) =>
      !Object.entries(resolvedIssues).some(
        ([role, labels]) =>
          labels.includes(issue) && fields[role]?.edit?.kind === 'correction' && fields[role].value,
      ),
  );
  if (
    !fields.price ||
    !amount.test(fields.price.value) ||
    !Number.isFinite(Number(fields.price.value))
  )
    if (!issues.some((issue) => issue.includes('金额'))) issues.push('金额需要核对');
  if (!fields.currency?.value && !issues.some((issue) => issue.includes('币种')))
    issues.push('缺少币种');
  if (!fields.unit?.value && !issues.some((issue) => issue.includes('计价单位')))
    issues.push('缺少计价单位');
  if (quote.mappingStatus !== 'confirmed') issues.unshift('区域映射待确认');
  const sourceSheet = quote.sheet || sheet;
  const model = effective[0].value;
  const configuration = fields.configuration?.value ?? '';
  const identityFingerprint = hash([
    quote.regionId,
    sourceSheet,
    model,
    configuration,
    effective[0].sourceRef,
    fields.configuration?.sourceRef,
  ]);
  const fingerprint = hash([
    quote.mappingStatus,
    identityFingerprint,
    Object.keys(fieldRoles).map((field) => fields[fieldRoles[field]]),
    quote.conflicts,
    issues,
  ]);
  const { fingerprint: approvedFingerprint, ...approved } = state.rows?.[key] ?? {};
  const eligible = !!approvedFingerprint && approvedFingerprint === fingerprint && !issues.length;
  return {
    key,
    rowSheet: sheet,
    sheet: sourceSheet,
    number,
    regionId: quote.regionId,
    mappingStatus: quote.mappingStatus,
    model,
    configuration,
    cells: effective,
    issues,
    fingerprint,
    identityFingerprint,
    eligible,
    ...(eligible && { reviewer: approved.reviewer, approvedAt: approved.at }),
  };
}

export function supplierQuoteRows(db, product, documentId, { query, keys } = {}) {
  if (keys && !keys.length) return [];
  const state = loadSupplierQuoteState(db, product, documentId, keys);
  const rows = db
    .prepare(
      `SELECT sheet,row_number,data FROM product_workbook_rows
    WHERE document_id=? AND json_type(data,'$[0].quote')='object'
    AND (? IS NULL OR instr(lower(?),lower(label))>0)
    ${keys ? "AND (sheet,row_number) IN (SELECT json_extract(value,'$[0]'),json_extract(value,'$[1]') FROM json_each(?))" : ''}
    ORDER BY sheet,row_number`,
    )
    .all(
      documentId,
      query ?? null,
      query ?? null,
      ...(keys ? [JSON.stringify(keys.filter((key) => key.startsWith('[')))] : []),
    );
  return rows.map(({ sheet, row_number: number, data }) =>
    supplierQuoteRow(documentId, sheet, number, JSON.parse(data), product, state),
  );
}

const escapeQuotePattern = (value) => value.replace(/[.*+?^$\x7b\x7d()|[\]\\]/gu, '\\$&');
export function quoteMatchesModel(row, query) {
  return (
    mentionsApplicableValue(query, row.model) &&
    (!row.configuration || mentionsApplicableValue(query, row.configuration))
  );
}

export function quoteTermsStatus(row, query) {
  const minimum = row.cells.find((cell) => cell.field === '起订量')?.value;
  const terms = row.cells.find((cell) => cell.field === '适用条件')?.value;
  const text = query.normalize('NFKC').toLowerCase();
  if (terms && !mentionsApplicableValue(text, terms)) return 'unknown';
  if (!minimum) return 'match';
  const parsed = /^(\d+(?:\.\d+)?)\s*(.*)$/u.exec(minimum.normalize('NFKC'));
  const unit = parsed?.[2] || row.cells.find((cell) => cell.field === '单位')?.value || '';
  if (!parsed || !unit) return 'unknown';
  const aliases = {
    件: '件|pcs?|pieces?',
    pc: '件|pcs?|pieces?',
    pcs: '件|pcs?|pieces?',
    piece: '件|pcs?|pieces?',
    pieces: '件|pcs?|pieces?',
    套: '套|sets?',
    set: '套|sets?',
    盒: '盒|box(?:es)?',
    box: '盒|box(?:es)?',
    箱: '箱|cartons?',
  };
  const words = aliases[unit.toLowerCase()] || unit.replace(/[.*+?^$\x7b\x7d()|[\]\\]/gu, '\\$&');
  const quantity = new RegExp(
    '(?<![a-z0-9.,_\\-–~])([1-9]\\d*(?:,\\d{3})*(?:\\.\\d+)?)\\s*(?:' + words + ')(?![a-z0-9])',
    'giu',
  );
  const matches = [...text.matchAll(quantity)].filter(({ index, 0: value }) => {
    const prefix = text
      .slice(0, index)
      .split(/[,.!?，。；;！？\n]/u)
      .at(-1);
    const suffix = text.slice(index + value.length, index + value.length + 32);
    const negatedOrder =
      /(?:少于|低于|不足|不到|小于|未达|不满|不超过|最多|不能|无法|不订|不买|不会|达不到|没有|\b(?:under|below|at most|(?:fewer|less) than|up to)\s*$|\b(?:cannot|can\s*not|can['’]t|couldn['’]t|won['’]t|not|no)\s*(?:(?:order|buy|take|reach|need|purchase)\s+)?$)/iu;
    if (
      negatedOrder.test(prefix) ||
      /^\s*(?:以下|以内|为上限|订不了|不够|or (?:less|fewer)\b)/iu.test(suffix)
    )
      return false;
    return (
      !/(?:起订量|最少订数|\bmoq|\bminimum(?: order)?)\s*(?:为|是|[:=])?\s*$/iu.test(prefix) &&
      !/^\s*(?:起订|起(?!码)|的起订量|(?:is (?:the )?)?(?:moq|minimum order)\b)/iu.test(suffix) &&
      !/\d\s*(?:[-–~至到]|or)\s*$/iu.test(prefix)
    );
  });
  const quantities = [...new Set(matches.map((match) => Number(match[1].replaceAll(',', ''))))];
  if (quantities.length !== 1) return 'unknown';
  return quantities[0] >= Number(parsed[1]) ? 'match' : 'excluded';
}

export function quoteMatchesTerms(row, query) {
  return quoteTermsStatus(row, query) === 'match';
}

export function supplierQuotePictures(db, product, documentId, rows, { historical = false } = {}) {
  const document = db
    .prepare(
      `SELECT json_extract(extraction,'$.figures') AS figures
    FROM product_documents WHERE id=?`,
    )
    .get(documentId);
  const state = loadSupplierQuoteState(db, product, documentId);
  const current = JSON.parse(document?.figures || '[]');
  const figures = historical
    ? [
        ...new Map(
          [...current, ...Object.values(state.pictures).flatMap(({ figure }) => figure || [])].map(
            (figure) => [figure.reviewKey, figure],
          ),
        ).values(),
      ]
    : current;
  if (!figures.length) return [];
  if (!rows && !historical) {
    const keys = new Set(
      Object.values(state.pictures).flatMap(({ bindings }) => bindings.map(({ key }) => key)),
    );
    const raw = db.prepare(
      'SELECT data FROM product_workbook_rows WHERE document_id=? AND sheet=? AND row_number=?',
    );
    rows = [...keys].flatMap((key) => {
      const [sheet, number] = JSON.parse(key);
      const stored = raw.get(documentId, sheet, number);
      return stored
        ? [supplierQuoteRow(documentId, sheet, number, JSON.parse(stored.data), product, state)]
        : [];
    });
  }
  const rowMap = rows && new Map(rows.map((row) => [row.key, row]));
  return figures
    .filter((figure) => figure.reviewKey)
    .map((figure) => {
      const review = state.pictures[figure.reviewKey];
      const bindings = (review?.bindings || []).filter((binding) => {
        if (!rowMap) return true;
        const row = rowMap.get(binding.key);
        return (
          row?.identityFingerprint === binding.fingerprint && row.mappingStatus === 'confirmed'
        );
      });
      const purpose =
        review && (!rowMap || !review.bindings.length || bindings.length)
          ? review.purpose
          : 'pending';
      return {
        ...figure,
        assetId: figure.sha ? supplierPictureId(documentId, figure.reviewKey) : undefined,
        purpose,
        bindings: purpose === 'pending' ? [] : bindings,
        allowAttachment: purpose !== 'pending' && !!review?.allowAttachment,
        ...(review && { reviewer: review.reviewer, approvedAt: review.at }),
      };
    });
}

export function supplierQuoteTargets(db, product, doc, { q = '', page = '1' }) {
  if (typeof q !== 'string' || q.length > 200 || !/^[1-9]\d{0,2}$/u.test(page))
    throw fail(400, '型号或页码有误');
  const where =
    " FROM product_workbook_rows WHERE document_id=? AND json_type(data,'$[0].quote')='object'" +
    (q.trim() ? ' AND instr(lower(label),lower(?))>0' : '');
  const args = [doc, ...(q.trim() ? [q.trim()] : [])];
  const total = db.prepare('SELECT count(*) n' + where).get(...args).n;
  const records = db
    .prepare(
      'SELECT sheet,row_number,data' + where + ' ORDER BY sheet,row_number LIMIT 20 OFFSET ?',
    )
    .all(...args, (Number(page) - 1) * 20);
  const rows = records.map(({ sheet, row_number: number, data }) => {
    const {
      key,
      model,
      configuration,
      mappingStatus,
      issues,
      sheet: sourceSheet,
      regionId,
    } = supplierQuoteRow(doc, sheet, number, JSON.parse(data), product);
    return {
      key,
      model,
      configuration,
      sheet: sourceSheet,
      number,
      regionId,
      ready:
        mappingStatus === 'confirmed' && !issues.some((issue) => identityIssues.includes(issue)),
    };
  });
  return { total, rows, pageSize: 20 };
}

export function supplierQuoteSummary(db, product, doc) {
  const state = loadSupplierQuoteState(db, product, doc.id);
  const approvedRows = Object.keys(state.rows).length;
  const pictures = doc.extraction.figures ?? [];
  const reviewedPictures = pictures.filter(
    (picture) =>
      state.pictures[picture.reviewKey]?.purpose &&
      state.pictures[picture.reviewKey].purpose !== 'pending',
  );
  const eligible =
    approvedRows +
    reviewedPictures.filter((picture) => state.pictures[picture.reviewKey].purpose !== 'reference')
      .length;
  const status = !eligible
    ? 'pending'
    : approvedRows === doc.extraction.rowCount &&
        reviewedPictures.length === pictures.length &&
        doc.extraction.quoteRegions.every((region) => region.status === 'confirmed')
      ? 'approved'
      : 'partial';
  return { approvedRows, approvedPictures: reviewedPictures.length, status, eligible };
}

export function reconcileSupplierQuoteState(db, product, documentId) {
  const state = loadSupplierQuoteState(db, product, documentId);
  const rows = supplierQuoteRows(db, product, documentId);
  const pictures = supplierQuotePictures(db, product, documentId, rows);
  const kept = new Set(rows.filter((row) => row.eligible).map((row) => row.key));
  for (const key of Object.keys(state.rows)) if (!kept.has(key)) delete state.rows[key];
  const reviewed = new Map(pictures.map((picture) => [picture.reviewKey, picture]));
  for (const [key, previous] of Object.entries(state.pictures)) {
    const picture = reviewed.get(key);
    if (!picture || picture.purpose === 'pending') delete state.pictures[key];
    else if (picture.bindings.length !== previous.bindings.length)
      state.pictures[key] = { ...previous, bindings: picture.bindings };
  }
  return sealSupplierQuoteState(db, documentId, state);
}

export function changeSupplierQuote(library, product, doc, input) {
  const { db } = library;
  const { action } = input;
  const state = loadSupplierQuoteState(db, product, doc.id);
  const rows = supplierQuoteRows(db, product, doc.id);
  const rowsByKey = new Map(rows.map((row) => [row.key, row]));
  const reviewer = typeof input.reviewer === 'string' ? input.reviewer.trim() : '';
  const at = new Date().toISOString();
  if (action !== 'edit' && (!reviewer || reviewer.length > 100))
    throw fail(400, '请填写审核人姓名');
  let cellEdits = product.cellEdits || [];
  const revision = loadQuoteRevision(db, product);
  const reason = typeof input.reason === 'string' ? input.reason.trim() : '';
  const requireReason = () => {
    if (!reason || reason.length > 500) throw fail(400, '请填写换版确认原因（最多 500 字）。');
  };
  const record = (id, change, choice, selected, note = reason) =>
    recordRevisionDecision(revision, id, change, {
      choice,
      reason: note,
      reviewer,
      at,
      ...(selected && { selected }),
    });
  if (action === 'carry' || action === 'history') {
    if (action === 'history') requireReason();
    const keys =
      action === 'carry' && typeof input.region === 'string' && input.keys === undefined
        ? Object.entries(revision?.changes || {})
            .filter(
              ([, change]) =>
                change.regionId === input.region && !change.decision && change.kind === 'carry',
            )
            .map(([id]) => id)
        : input.keys;
    for (const { id, entry, change } of revisionDecisionTargets(
      db,
      product,
      revision,
      keys,
      action === 'carry' ? 'carry' : 'missing',
    )) {
      if (action === 'history') {
        record(id, change, 'history');
        continue;
      }
      const [key] = change.keys;
      if (entry.row) {
        const next = rowsByKey.get(key);
        if (!next || state.rows[key] || next.cells.some((cell) => cell.edit))
          throw fail(409, '当前报价已有校对，请从原表核对后确认。');
        for (const cell of entry.row.cells.filter((cell) => cell.edit)) {
          const target = next.cells.find(({ field }) => field === cell.field);
          if (!target) throw fail(409, '报价字段已变化，请重新核对。');
          cellEdits = [
            ...cellEdits,
            {
              ...cell.edit,
              documentId: doc.id,
              sheet: next.rowSheet,
              ref: target.ref,
              raw: target.raw,
              candidate: target.candidate,
              sourceRef: target.originalRef,
              sourceText: target.raw,
              changedAt: at,
            },
          ];
        }
        const stored = db
          .prepare(
            'SELECT data FROM product_workbook_rows WHERE document_id=? AND sheet=? AND row_number=?',
          )
          .get(doc.id, next.rowSheet, next.number);
        const row = supplierQuoteRow(doc.id, next.rowSheet, next.number, JSON.parse(stored.data), {
          cellEdits,
        });
        if (row.issues.length) throw fail(409, '报价字段已变化，请重新核对。');
        state.rows[key] = { fingerprint: row.fingerprint, row, reviewer, at };
        record(id, change, 'carry', rowEvidence(row), '原表金额、币种、单位及适用条件一致');
      } else {
        const current = doc.extraction.figures.find((figure) => figure.reviewKey === key);
        if (!current || state.pictures[key]) throw fail(409, '当前配图已有校对，请重新核对。');
        reviewPicture(
          doc,
          state,
          rowsByKey,
          {
            key,
            purpose: entry.picture.purpose,
            keys: current.candidates.map((target) => target.key),
            allowAttachment: entry.picture.allowAttachment,
          },
          reviewer,
          at,
        );
        record(
          id,
          change,
          'carry',
          pictureEvidence({ ...current, ...state.pictures[key] }),
          '图片字节和适用范围一致',
        );
      }
    }
  } else if (action === 'edit') {
    const { key, ref, kind, sourceRef } = input;
    const row = rowsByKey.get(key);
    const cell = row?.cells.find((cell) => cell.ref === ref);
    const role = cell && fieldRoles[cell.field];
    const value = typeof input.value === 'string' ? input.value.trim() : '';
    if (
      !role ||
      value.length > 4000 ||
      !['correction', 'adjustment'].includes(kind) ||
      (kind === 'adjustment' && role !== 'price')
    )
      throw fail(400, '请选择需校对的报价字段和修改用途');
    if (role === 'price' && value && (!amount.test(value) || !Number.isFinite(Number(value))))
      throw fail(400, '请输入有效的非负金额');
    if (role === 'minimum' && value && !/^\d+(?:\.\d+)?(?:\s*[\p{Script=Han}a-z]+)?$/iu.test(value))
      throw fail(400, '请输入有效的起订量');
    let source;
    if (kind === 'correction') {
      if (!value || !cellRef.test(sourceRef ?? '')) throw fail(400, '请填写校正值和原表单元格');
      const region = doc.extraction.quoteRegions.find(({ id }) => id === row.regionId);
      source = supplierQuoteSource(
        library.k.documents.workbookBytes(product.id, doc.id),
        region,
        row.number,
        sourceRef,
        role,
        value,
      );
    }
    cellEdits = cellEdits.filter(
      (edit) => edit.documentId !== doc.id || edit.sheet !== row.rowSheet || edit.ref !== cell.ref,
    );
    cellEdits.push({
      documentId: doc.id,
      sheet: row.rowSheet,
      ref: cell.ref,
      value,
      kind,
      raw: cell.raw,
      candidate: cell.candidate,
      sourceRef: source?.ref ?? cell.sourceRef,
      sourceText: source?.text ?? cell.raw,
      changedAt: at,
    });
    delete state.rows[key];
    if (role === 'configuration' && (value !== cell.value || source?.ref !== cell.sourceRef)) {
      for (const [pictureKey, picture] of Object.entries(state.pictures)) {
        const bindings = picture.bindings.filter((binding) => binding.key !== key);
        if (bindings.length) state.pictures[pictureKey] = { ...picture, bindings };
        else if (picture.bindings.length) delete state.pictures[pictureKey];
      }
    }
  } else if (action === 'approve' || action === 'withdraw') {
    const { keys } = input;
    if (
      !Array.isArray(keys) ||
      !keys.length ||
      keys.length > 3000 ||
      new Set(keys).size !== keys.length
    )
      throw fail(400, '请选择需审核的报价行');
    const differences = revisionReviewEntries(revision, 'row', keys);
    if (differences.some(([, change]) => !change.decision) && action === 'approve') requireReason();
    for (const key of keys) {
      const row = rowsByKey.get(key);
      if (!row || (action === 'approve' && row.issues.length))
        throw fail(400, '报价仍有待核对的字段，请先处理后再审核');
      if (action === 'withdraw') delete state.rows[key];
      else {
        state.rows[key] = { fingerprint: row.fingerprint, row, reviewer, at };
        for (const recheck of revision?.rechecks || []) {
          if (
            !recheck.resolved &&
            recheck.documentId === doc.id &&
            recheck.sheet === row.rowSheet &&
            Number(recheck.ref.match(/\d+$/u)?.[0]) === row.number
          )
            recheck.resolved = { reviewer, at };
        }
      }
      for (const [id, change] of differences.filter(([, change]) => change.keys.includes(key)))
        record(
          id,
          change,
          action === 'approve' ? 'confirmed' : 'withdrawn',
          rowEvidence(row),
          reason || '撤回条目审核',
        );
    }
  } else if (action === 'picture') {
    const differences = revisionReviewEntries(revision, 'picture', [input.key]);
    if (differences.some(([, change]) => !change.decision)) requireReason();
    reviewPicture(doc, state, rowsByKey, input, reviewer, at);
    for (const [id, change] of differences) {
      const selected = state.pictures[input.key];
      record(
        id,
        change,
        input.purpose === 'pending' || input.purpose === 'reference' ? 'withdrawn' : 'confirmed',
        pictureEvidence({ ...selected.figure, ...selected }),
        reason || '更新配图审核',
      );
    }
  } else throw fail(400, '请选择报价审核操作');
  const quoteReviewSet = sealSupplierQuoteState(db, doc.id, state);
  const quoteRevisionSet = sealQuoteRevision(db, product, revision);
  const next = { ...product, cellEdits, quoteReviewSet, quoteRevisionSet };
  const { eligible } = supplierQuoteSummary(db, next, doc);
  return library.k.save(
    {
      ...next,
      status: eligible || (revision && product.status === 'approved') ? 'approved' : 'draft',
      approvedBy: reviewer || product.approvedBy,
    },
    { expectedVersion: product.version, reviewedDocumentItems: true },
  );
}

function reviewPicture(doc, state, rows, { key, purpose, keys, allowAttachment }, reviewer, at) {
  const figure = doc.extraction.figures?.find((figure) => figure.reviewKey === key);
  if (!figure?.sha || !Object.hasOwn(uses, purpose)) throw fail(400, '请选择原表配图和用途');
  const single = purpose === 'main' || purpose === 'detail';
  const scoped = single || purpose === 'shared';
  if (figure.suggestion === 'reference' && scoped)
    throw fail(400, '专用图片区以外的原表图仅供查看');
  if (
    !Array.isArray(keys) ||
    new Set(keys).size !== keys.length ||
    (single && keys.length !== 1) ||
    (purpose === 'shared' && !keys.length) ||
    (!scoped && keys.length) ||
    (allowAttachment && !scoped)
  )
    throw fail(400, '请明确选择配图适用的型号和配置');
  const bindings = keys.map((key) => {
    const row = rows.get(key);
    if (
      !row ||
      row.mappingStatus !== 'confirmed' ||
      row.issues.some((issue) => identityIssues.includes(issue))
    )
      throw fail(400, '适用报价的型号、配置或映射仍待确认');
    return {
      key,
      model: row.model,
      configuration: row.configuration,
      sheet: row.sheet,
      number: row.number,
      regionId: row.regionId,
      fingerprint: row.identityFingerprint,
    };
  });
  if (
    purpose === 'main' &&
    Object.entries(state.pictures).some(
      ([otherKey, review]) =>
        otherKey !== key &&
        review.purpose === 'main' &&
        review.bindings.some((b) => b.key === keys[0]),
    )
  )
    throw fail(409, '此报价行已有已审核主图，请先处理原主图');
  state.pictures[key] = {
    purpose,
    bindings,
    allowAttachment: !!allowAttachment,
    reviewer,
    at,
    figure,
  };
}

export function quotePicturesForRow(pictures, key) {
  return pictures
    .filter((picture) => picture.bindings.some((b) => b.key === key))
    .map((picture) => ({
      id: picture.assetId,
      slot: uses[picture.purpose],
      origin: picture.source,
    }));
}
