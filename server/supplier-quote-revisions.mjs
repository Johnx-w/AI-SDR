import { createHash } from 'node:crypto';
import {
  loadSupplierQuoteState,
  supplierQuotePictures,
  supplierQuoteRows,
} from './supplier-quote-review.mjs';

const fail = (status, message) => Object.assign(new Error(message), { status });
const norm = (value) =>
  String(value ?? '')
    .normalize('NFKC')
    .trim()
    .replace(/\s+/gu, ' ')
    .toLowerCase();
const decimal = (value) => {
  const normalized = norm(value);
  if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/u.test(normalized)) return normalized;
  const [integer, fraction = ''] = normalized.split('.');
  const whole = integer.replace(/^0+(?=\d)/u, '') || '0';
  const tail = fraction.replace(/0+$/u, '');
  return tail ? whole + '.' + tail : whole;
};
const field = (row, name) => row.cells.find((cell) => cell.field === name);
const price = (row) => field(row, '参考价格');
const config = (row) => field(row, '配置')?.candidate;
const identity = (row) => JSON.stringify([norm(row.model), norm(config(row))]);
const terms = (row) =>
  ['起订量', '适用条件'].map((name) => norm(field(row, name)?.candidate)).join('\n');
const rawTerms = (row) => [
  ...['币种', '单位', '起订量', '适用条件'].map((name) => norm(field(row, name)?.candidate)),
  decimal(price(row)?.candidate),
  norm(price(row)?.formula),
  row.cells[0].quote?.conflicts.map(({ text }) => norm(text)).sort(),
];
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const key = ({ documentId, version, row, picture }) =>
  JSON.stringify([documentId, version, row?.key ?? picture?.reviewKey]);
const bindingId = ({ model, configuration }) => JSON.stringify([norm(model), norm(configuration)]);
const scope = (bindings) => [...new Set(bindings.map(bindingId))].sort();
const labels = {
  changed: '供应商原表的金额、币种、计价单位或适用条件已变更',
  ambiguous: '新版有拆分、重复或配置变化，需核对完整型号及适用条件',
  picture: '新版图片已更换或适用范围有变化',
  missing: '新版未找到该条目',
  retired: '已确认新版，该旧条目仅留历史',
  withdrawn: '该条报价或配图已撤回审核',
  withdrawnAtSource: '新版原表已明确撤销该条报价',
};

const revisionSource =
  'FROM supplier_quote_revision_sets WHERE id=? AND product_id=? AND document_id=?';
const revisionScope = (product) => [
  product.quoteRevisionSet || '',
  product.id,
  product.documentIds?.[0] ?? '',
];

export function initSupplierQuoteRevisions(db) {
  db.function('quote_normalize', { deterministic: true }, norm);
  db.exec(`CREATE TABLE IF NOT EXISTS supplier_quote_revision_sets(
    id TEXT PRIMARY KEY, product_id TEXT NOT NULL, document_id TEXT NOT NULL, data TEXT NOT NULL
  ) WITHOUT ROWID;
  CREATE TABLE IF NOT EXISTS supplier_quote_parse_attempts(
    product_id TEXT PRIMARY KEY, token TEXT NOT NULL
  ) WITHOUT ROWID;`);
}

export function loadQuoteRevision(db, product) {
  const row =
    product.quoteRevisionSet &&
    db
      .prepare(
        'SELECT data FROM supplier_quote_revision_sets WHERE id=? AND product_id=? AND document_id=?',
      )
      .get(product.quoteRevisionSet, product.id, product.documentIds?.[0] ?? '');
  return row ? JSON.parse(row.data) : undefined;
}

export function sealQuoteRevision(db, product, revision) {
  if (!revision) return undefined;
  const data = JSON.stringify(revision);
  const document = product.documentIds[0];
  const hash = createHash('sha256').update(product.id).update(document).update(data).digest('hex');
  db.prepare('INSERT OR IGNORE INTO supplier_quote_revision_sets VALUES (?,?,?,?)').run(
    hash,
    product.id,
    document,
    data,
  );
  return hash;
}

function origin(db, product, documentId, version) {
  const file = db
    .prepare(
      "SELECT json_extract(metadata,'$.name') AS file FROM product_documents WHERE id=? AND product_id=?",
    )
    .get(documentId, product.id)?.file;
  return { documentId, version, file };
}

function currentRecords(db, product, { query, pictures = true, rows = true } = {}) {
  const doc = product.documentIds?.[0];
  if (!doc || !product.quoteReviewSet) return { rows: [], pictures: [] };
  const source = origin(db, product, doc, product.version);
  return {
    rows: rows
      ? supplierQuoteRows(db, product, doc, { query })
          .filter((row) => row.eligible)
          .map((row) => ({ ...source, row }))
      : [],
    pictures: pictures
      ? supplierQuotePictures(db, product, doc)
          .filter((picture) => picture.purpose !== 'pending' && picture.bindings.length)
          .map((picture) => ({ ...source, picture }))
      : [],
  };
}

function olderRecords(
  db,
  product,
  revision,
  { query, pictures = true, rows = true, paginated = false } = {},
) {
  if (!revision) return { rows: [], pictures: [] };
  const cache = new Map();
  const get = (version, documentId) => {
    const id = JSON.stringify([version, documentId]);
    if (!cache.has(id)) {
      const stored = db
        .prepare('SELECT data FROM material_versions WHERE product_id=? AND revision=?')
        .get(product.id, version);
      const live =
        !stored &&
        db
          .prepare(
            "SELECT data FROM product_knowledge WHERE id=? AND json_extract(data,'$.version')=?",
          )
          .get(product.id, version);
      const previous = (stored || live) && JSON.parse((stored || live).data);
      const rowKeys = paginated
        ? revision.rows
            .filter((row) => row.version === version && row.documentId === documentId)
            .map((row) => row.key)
        : undefined;
      const review = previous && loadSupplierQuoteState(db, previous, documentId, rowKeys);
      cache.set(id, {
        source: origin(db, product, documentId, version),
        rows: review?.rows || {},
        pictures:
          pictures &&
          previous &&
          (!paginated ||
            revision.pictures.some(
              (picture) => picture.version === version && picture.documentId === documentId,
            ))
            ? new Map(
                supplierQuotePictures(db, previous, documentId, undefined, {
                  historical: true,
                }).map((picture) => [picture.reviewKey, picture]),
              )
            : new Map(),
      });
    }
    return cache.get(id);
  };
  const load = (records, type) =>
    records.flatMap((record) => {
      if (query && type === 'row' && !norm(query).includes(norm(record.model))) return [];
      const stored = get(record.version, record.documentId);
      const approved = type === 'row' ? stored.rows[record.key] : stored.pictures.get(record.key);
      if (!approved) return [];
      const value =
        type === 'row'
          ? {
              ...approved.row,
              eligible: true,
              reviewer: approved.reviewer,
              approvedAt: approved.at,
            }
          : approved;
      return [{ ...stored.source, [type]: value, ...(record.reason && { reason: record.reason }) }];
    });
  return {
    rows: rows ? load(revision.rows, 'row') : [],
    pictures: pictures ? load(revision.pictures, 'picture') : [],
  };
}

function project(db, product, revision, options) {
  const active = currentRecords(db, product, options);
  const old = olderRecords(db, product, revision, options);
  const selectedRows = new Set(
    active.rows.map(({ row }) => JSON.stringify([identity(row), terms(row)])),
  );
  const selectedPictures = new Set(
    active.pictures.map(({ picture }) =>
      JSON.stringify([picture.purpose, scope(picture.bindings), picture.sha]),
    ),
  );
  for (const entry of old.rows) {
    const change = revision.changes[key(entry)];
    if (
      !change?.decision &&
      !change?.reason &&
      !entry.reason &&
      !selectedRows.has(JSON.stringify([identity(entry.row), terms(entry.row)]))
    )
      active.rows.push(entry);
  }
  for (const entry of old.pictures) {
    const change = revision.changes[key(entry)];
    if (
      !change?.decision &&
      !change?.reason &&
      !entry.reason &&
      !selectedPictures.has(
        JSON.stringify([entry.picture.purpose, scope(entry.picture.bindings), entry.picture.sha]),
      )
    )
      active.pictures.push(entry);
  }
  const blocked = (entries) =>
    entries.flatMap((entry) => {
      const change = revision.changes[key(entry)];
      const reason = change?.decision
        ? { history: labels.retired, withdrawn: labels.withdrawn }[change.decision.choice]
        : change?.reason || entry.reason;
      return reason ? [{ ...entry, reason }] : [];
    });
  return { ...active, blockedRows: blocked(old.rows), blockedPictures: blocked(old.pictures) };
}

export function effectiveSupplierQuote(db, product, options) {
  if (product?.status !== 'approved')
    return { rows: [], pictures: [], blockedRows: [], blockedPictures: [] };
  return project(db, product, loadQuoteRevision(db, product), options);
}

export function beginQuoteRevision(db, product, phase = 'pending') {
  const { rows, pictures, blockedRows, blockedPictures } = effectiveSupplierQuote(db, product);
  const compact = (entry) => ({
    documentId: entry.documentId,
    version: entry.version,
    key: entry.row?.key ?? entry.picture.reviewKey,
    model: entry.row?.model || entry.picture.bindings.map(({ model }) => model).join(' '),
    ...(entry.reason && { reason: entry.reason }),
  });
  return {
    phase,
    rows: [
      ...rows,
      ...blockedRows.filter(
        ({ reason }) => reason !== labels.retired && reason !== labels.withdrawn,
      ),
    ].map(compact),
    pictures: [
      ...pictures,
      ...blockedPictures.filter(
        ({ reason }) => reason !== labels.retired && reason !== labels.withdrawn,
      ),
    ].map(compact),
    changes: {},
  };
}

const compareRow = (row, group, complete) => {
  const model = norm(row.model);
  const candidates = group.get(model) ?? [];
  if (!candidates.length) {
    const split = [...group]
      .filter(([candidate]) =>
        ['-', '/', '_'].some((separator) => candidate.startsWith(model + separator)),
      )
      .flatMap(([, rows]) => rows);
    if (split.length > 1)
      return {
        kind: 'ambiguous',
        keys: split.map((candidate) => candidate.key),
        reason: labels.ambiguous,
      };
  }
  const sameConfig = candidates.filter((candidate) => identity(candidate) === identity(row));
  const sameTerms = sameConfig.filter((candidate) => terms(candidate) === terms(row));
  const matched = sameTerms.length ? sameTerms : sameConfig.length ? sameConfig : candidates;
  if (!matched.length) return { kind: complete ? 'missing' : 'unknown', keys: [] };
  const keys = matched.map((candidate) => candidate.key);
  if (matched.length !== 1 || !sameConfig.length || (sameConfig.length > 1 && !sameTerms.length))
    return { kind: 'ambiguous', keys, reason: labels.ambiguous };
  const [next] = matched;
  if (next.issues.includes('供应商已撤销该条报价'))
    return { kind: complete ? 'missing' : 'changed', keys, reason: labels.withdrawnAtSource };
  if (!same(rawTerms(row), rawTerms(next)))
    return { kind: 'changed', keys, reason: labels.changed };
  if (next.mappingStatus !== 'confirmed') return { kind: 'mapping', keys };
  const canCarry = !next.issues.filter((issue) =>
    ['缺少完整型号列', '缺少区分重复型号的配置', '同型号的配置及价格条件重复'].includes(issue),
  ).length;
  const evidenceUnchanged = row.cells.every((cell) => {
    if (cell.edit?.kind !== 'correction') return true;
    const candidate = field(next, cell.field);
    return norm(cell.edit.sourceText) === norm(candidate?.raw);
  });
  return canCarry && evidenceUnchanged
    ? { kind: 'carry', keys }
    : { kind: 'changed', keys, reason: labels.changed };
};

function comparePicture(picture, figures, rows, byBinding, complete) {
  const applicable = scope(picture.bindings);
  const related = figures.filter(
    (next) =>
      next.sha === picture.sha ||
      next.candidates?.some((binding) => applicable.includes(bindingId(binding))),
  );
  const exact = related.filter(
    (next) =>
      next.sha === picture.sha &&
      same(scope(next.candidates || []), applicable) &&
      next.candidates.length === picture.bindings.length &&
      (picture.purpose !== 'main' || next.suggestion === 'main') &&
      next.suggestion !== 'reference',
  );
  if (exact.length === 1) {
    const [next] = exact;
    const precise = next.candidates.every(
      (binding) => rows.has(binding.key) && byBinding.get(bindingId(binding))?.length === 1,
    );
    if (precise) {
      return {
        kind: next.candidates.every(
          (binding) => rows.get(binding.key).mappingStatus === 'confirmed',
        )
          ? 'carry'
          : 'mapping',
        keys: [next.reviewKey],
      };
    }
  }
  if (related.length)
    return { kind: 'picture', keys: related.map((next) => next.reviewKey), reason: labels.picture };
  const applicableStillMapped = [...rows.values()].some(
    (row) => row.mappingStatus === 'confirmed' && applicable.includes(bindingId(row)),
  );
  return applicableStillMapped && complete
    ? { kind: 'picture', keys: [], reason: labels.picture }
    : { kind: complete ? 'missing' : 'unknown', keys: [] };
}

export function refreshQuoteRevision(db, product, document, revision) {
  if (!revision) return;
  const rows = supplierQuoteRows(db, product, document.id);
  const figures = document.extraction.quoteRegions ? document.extraction.figures || [] : [];
  const complete =
    !!document.extraction.quoteRegions?.length &&
    document.extraction.quoteRegions.every((region) => region.status === 'confirmed');
  const byModel = Map.groupBy(rows, (row) => norm(row.model));
  const byKey = new Map(rows.map((row) => [row.key, row]));
  const byBinding = Map.groupBy(rows, bindingId);
  const byFigure = new Map(figures.map((figure) => [figure.reviewKey, figure]));
  const old = olderRecords(db, product, revision);
  const changes = {};
  for (const entry of [...old.rows, ...old.pictures]) {
    const id = key(entry);
    const change = entry.row
      ? compareRow(entry.row, byModel, complete)
      : comparePicture(entry.picture, figures, byKey, byBinding, complete);
    if (change.kind === 'carry') {
      const target = change.keys[0];
      const targetRows = entry.row
        ? [byKey.get(target)]
        : (byFigure.get(target)?.candidates || []).map((binding) => byKey.get(binding.key));
      const regions = new Set(targetRows.map((row) => row?.regionId));
      if (regions.size === 1) [change.regionId] = regions;
    }
    const previous = revision.changes[id];
    const reason = change.reason || previous?.reason || entry.reason;
    changes[id] = {
      ...change,
      ...(reason && { reason }),
      ...(previous?.decisions && {
        decision: previous.decision,
        decisions: previous.decisions,
      }),
    };
  }
  return { ...revision, phase: 'ready', complete, changes };
}

export function quoteRevisionStatus(db, product) {
  if (!product.quoteRevisionSet) return;
  const status = db
    .prepare(
      `WITH revision AS (SELECT data ${revisionSource}),
    changes AS MATERIALIZED (
      SELECT id, value FROM revision, json_each(revision.data,'$.changes')
      WHERE json_type(value,'$.decision') IS NULL
    ), carries AS (
      SELECT json_extract(value,'$.regionId') AS region_id, count(*) AS count
      FROM changes WHERE json_extract(value,'$.kind')='carry'
        AND coalesce(json_extract(value,'$.regionId'),'')!=''
      GROUP BY region_id ORDER BY min(changes.id)
    )
    SELECT json_extract(data,'$.phase') AS phase,
      coalesce(json_extract(data,'$.attemptType'),'replacement') AS attemptType,
      json_extract(data,'$.message') AS message,
      json_extract(data,'$.complete') AS complete,
      (SELECT count(*) FROM changes WHERE json_extract(value,'$.kind')
        IN ('changed','ambiguous','missing','picture')) AS unresolved,
      (SELECT json_group_array(json_object('id',region_id,'count',count)) FROM carries) AS carryRegions,
      (SELECT count(*) FROM json_each(data,'$.rechecks')
        WHERE coalesce(json_extract(value,'$.resolved'),0)=0) AS recheckCount
    FROM revision`,
    )
    .get(...revisionScope(product));
  if (!status) return;
  return {
    ...status,
    message: status.message ?? undefined,
    complete: !!status.complete,
    carryRegions: JSON.parse(status.carryRegions),
  };
}

export function rowEvidence(row) {
  return {
    key: row.key,
    sheet: row.sheet,
    number: row.number,
    regionId: row.regionId,
    model: row.model,
    configuration: row.configuration,
    mappingStatus: row.mappingStatus,
    issues: row.issues,
    values: row.cells
      .filter((cell) => ['参考价格', '币种', '单位', '起订量', '适用条件'].includes(cell.field))
      .map(({ field, raw, candidate, value, sourceRef, originalRef, edit }) => ({
        field,
        raw,
        candidate,
        value,
        sourceRef,
        originalRef,
        ...(edit && { edit }),
      })),
  };
}

export function pictureEvidence({
  reviewKey,
  sha,
  source,
  sheet,
  range,
  caption,
  captionRef,
  label,
  assetId,
  purpose,
  allowAttachment,
  bindings,
  candidates,
  reviewer,
  approvedAt,
  index,
}) {
  return {
    reviewKey,
    sha,
    source,
    sheet,
    range,
    caption,
    captionRef,
    label,
    assetId,
    purpose,
    allowAttachment,
    bindings,
    candidates,
    reviewer,
    approvedAt,
    index,
  };
}

const revisionEntries = `WITH revision AS (SELECT data ${revisionSource}),
  records AS (
    SELECT 0 AS type, entry.key AS position, entry.value AS record
      FROM revision, json_each(revision.data,'$.rows') AS entry
    UNION ALL
    SELECT 1, entry.key, entry.value
      FROM revision, json_each(revision.data,'$.pictures') AS entry
  ), changes AS MATERIALIZED (
    SELECT change.key AS reference, change.value AS detail
      FROM revision, json_each(revision.data,'$.changes') AS change
  )`;
const revisionSearch = "WHERE (?='' OR instr(quote_normalize(json_extract(record,'$.model')),?)>0)";

export function quoteRevisionPage(db, product, document, { page = '1', q = '' } = {}) {
  if (!/^[1-9]\d{0,3}$/u.test(page) || typeof q !== 'string' || q.length > 200)
    throw fail(400, '型号或页码有误');
  const status = quoteRevisionStatus(db, product);
  if (!status) throw fail(404, '此素材版本没有报价换版对照');
  const pageSize = 12;
  const offset = (Number(page) - 1) * pageSize;
  const search = norm(q);
  const args = [...revisionScope(product), search, search];
  const selected = db
    .prepare(
      `${revisionEntries}
    SELECT changes.reference AS changeId, changes.detail AS change, type, record
    FROM records
    LEFT JOIN changes ON changes.reference=json_array(
      json_extract(record,'$.documentId'),json_extract(record,'$.version'),json_extract(record,'$.key'))
    ${revisionSearch}
    ORDER BY CASE
      WHEN json_type(changes.detail,'$.decision') IS NOT NULL THEN 3
      WHEN coalesce(json_extract(changes.detail,'$.reason'),json_extract(record,'$.reason'),'')!='' THEN 0
      WHEN json_extract(changes.detail,'$.kind')='missing' THEN 1
      ELSE 2 END, type, position
    LIMIT ? OFFSET ?`,
    )
    .all(...args, pageSize, offset);
  const referenceId = ({ documentId, version, key }) => JSON.stringify([documentId, version, key]);
  const matches = selected.map(({ type, record, changeId, change }) => {
    const details = JSON.parse(record);
    return {
      type,
      details,
      id: changeId ?? referenceId(details),
      change: JSON.parse(change) ?? { kind: 'unknown', keys: [] },
    };
  });
  const old = olderRecords(
    db,
    product,
    {
      rows: matches.filter((item) => item.type === 0).map((item) => item.details),
      pictures: matches.filter((item) => item.type === 1).map((item) => item.details),
    },
    { paginated: true },
  );
  const candidates = [...new Set(matches.flatMap(({ change }) => change.keys.slice(0, 30)))];
  const rows = new Map(
    supplierQuoteRows(db, product, document.id, { keys: candidates }).map((row) => [row.key, row]),
  );
  const figures = old.pictures.length
    ? new Map(
        supplierQuotePictures(db, product, document.id).map((picture) => [
          picture.reviewKey,
          picture,
        ]),
      )
    : new Map();
  const records = new Map([...old.rows, ...old.pictures].map((entry) => [key(entry), entry]));
  const result = matches
    .filter(({ id }) => records.has(id))
    .map(({ id, change }) => {
      const entry = records.get(id);
      const { row, picture, ...source } = entry;
      const format = row ? rowEvidence : pictureEvidence;
      const next = row ? rows : figures;
      return {
        id,
        type: row ? 'row' : 'picture',
        kind: change.kind,
        reason:
          change.reason || entry.reason || (change.kind === 'missing' ? labels.missing : undefined),
        old: {
          ...source,
          value: format(row || picture),
          effective:
            product.status === 'approved' && !change.decision && !change.reason && !entry.reason,
        },
        candidates: change.keys
          .slice(0, 30)
          .map((id) => next.get(id))
          .filter(Boolean)
          .map(format),
        candidateCount: change.keys.length,
        decision: change.decision,
        decisions: change.decisions,
      };
    });
  return {
    ...status,
    version: product.version,
    entries: result,
    total: db
      .prepare(`${revisionEntries} SELECT count(*) AS total FROM records ${revisionSearch}`)
      .get(...args).total,
    pageSize,
    rechecks: db
      .prepare(
        `WITH revision AS (SELECT data ${revisionSource})
      SELECT entry.value AS record FROM revision, json_each(revision.data,'$.rechecks') AS entry
      ${revisionSearch} ORDER BY entry.key LIMIT ? OFFSET ?`,
      )
      .all(...args, pageSize, offset)
      .map(({ record }) => JSON.parse(record)),
  };
}

export function revisionReviewEntries(revision, action, targets) {
  if (!revision) return [];
  const entries = action === 'picture' ? revision.pictures : revision.rows;
  return entries.flatMap((record) => {
    const id = JSON.stringify([record.documentId, record.version, record.key]);
    const change = revision.changes[id];
    return change?.keys.some((candidate) => targets.includes(candidate)) ? [[id, change]] : [];
  });
}

export function recordRevisionDecision(revision, id, change, decision) {
  revision.changes[id] = {
    ...change,
    decision,
    decisions: [...(change.decisions || []), decision],
  };
}

export function revisionDecisionTargets(db, product, revision, ids, kind) {
  if (
    !revision ||
    !Array.isArray(ids) ||
    !ids.length ||
    ids.length > revision.rows.length + revision.pictures.length ||
    new Set(ids).size !== ids.length ||
    ids.some((id) => revision.changes[id]?.kind !== kind || revision.changes[id]?.decision)
  )
    throw fail(409, '请刷新换版对照并重新选择要确认的条目。');
  const chosen = new Set(ids);
  const old = olderRecords(db, product, revision);
  const targets = [...old.rows, ...old.pictures].filter((entry) => chosen.has(key(entry)));
  if (targets.length !== chosen.size) throw fail(409, '历史审核记录已变化。');
  return targets.map((entry) => ({ id: key(entry), entry, change: revision.changes[key(entry)] }));
}
