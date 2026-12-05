import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  documentLink,
  tradeDocumentApi,
  tradeDocumentErrorText,
  type TradeDocument,
  type TradeExcelOptions,
  type TradeExcelSheet,
  type TradeExcelState,
} from '../services/tradeDocuments';

const optionLabels = [
  ['letterhead', '抬头'],
  ['stamp', '印章'],
  ['signature', '签名'],
  ['productImages', '商品图片'],
] as const;

function ExcelGrid({ sheet }: { sheet: TradeExcelSheet }) {
  return (
    <div
      className="trade-table-scroll trade-excel-grid"
      role="region"
      aria-label={sheet.name + ' 工作表预览'}
      tabIndex={0}
    >
      <table>
        <caption>{sheet.name}</caption>
        <colgroup>
          {sheet.columns.map(({ width }, index) => (
            <col key={index} style={{ width: width * 7 + 'px' }} />
          ))}
        </colgroup>
        <tbody>
          {sheet.rows.map(({ kind, values }, row) => (
            <tr
              key={row}
              className={'trade-excel-' + kind}
              style={
                ['title', 'header'].includes(kind)
                  ? { backgroundColor: '#' + sheet.color }
                  : undefined
              }
            >
              {kind === 'title' || kind === 'notice' ? (
                <th colSpan={sheet.columns.length}>{String(values[0])}</th>
              ) : kind === 'meta' ? (
                <>
                  <th scope="row">{String(values[0] || '')}</th>
                  <td colSpan={sheet.columns.length - 1}>{String(values[1] || '')}</td>
                </>
              ) : (
                sheet.columns.map((_, col) => {
                  const value = values[col];
                  const image = sheet.artwork.find(
                    (item) => item.row === row + 1 && item.col === col + 1,
                  );
                  const display =
                    typeof value === 'object'
                      ? value.result.toFixed(2)
                      : typeof value === 'number' &&
                          ['Unit price', '单价'].includes(sheet.columns[col].title)
                        ? value.toFixed(2)
                        : value;
                  return kind === 'header' ? (
                    <th key={col} scope="col">
                      {display}
                    </th>
                  ) : (
                    <td key={col}>
                      {image && (
                        <img
                          src={image.src}
                          alt={image.label}
                          width={image.width}
                          height={image.height}
                        />
                      )}
                      {display}
                    </td>
                  );
                })
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function TradeExcelPage({ document }: { document: TradeDocument }) {
  const [data, setData] = useState<TradeExcelState>();
  const [options, setOptions] = useState<TradeExcelOptions>();
  const [sheet, setSheet] = useState(0);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [pending, setPending] = useState(false);
  const [reload, setReload] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setError('');
    void tradeDocumentApi.excel(document.id, controller.signal).then(
      (result) => {
        if (controller.signal.aborted) return;
        setData(result);
        setOptions(result.options);
      },
      (error) => {
        if (!controller.signal.aborted) setError(tradeDocumentErrorText(error));
      },
    );
    return () => controller.abort();
  }, [document.id, reload]);
  const changed = data && options && JSON.stringify(data.options) !== JSON.stringify(options);
  const current = options && data?.templates.find((template) => template.id === options.templateId);
  function update(key: keyof TradeExcelOptions, value: string | boolean) {
    if (!options) return;
    const updated = { ...options, [key]: value };
    if (!data?.templates.find(({ id }) => id === updated.templateId)?.productImages)
      updated.productImages = false;
    setOptions(updated);
    setNotice('');
  }
  function save() {
    if (!data || !options || pending || !changed) return;
    setPending(true);
    setError('');
    setNotice('');
    void tradeDocumentApi
      .saveExcel(document.id, data, options)
      .then(
        (next) => {
          setData(next);
          setOptions(next.options);
          setSheet(0);
          setNotice('已保存配置并更新预览。');
        },
        (error) => setError(tradeDocumentErrorText(error)),
      )
      .finally(() => setPending(false));
  }
  function download() {
    if (!data || pending || changed) return;
    setPending(true);
    setError('');
    setNotice('');
    void tradeDocumentApi
      .excelFile(document.id, data.key)
      .then(
        ({ blob, name }) => {
          const url = URL.createObjectURL(blob);
          const link = window.document.createElement('a');
          link.href = url;
          link.download = name;
          link.click();
          window.setTimeout(() => URL.revokeObjectURL(url), 60000);
          setNotice('已生成当前版本的 Excel。');
        },
        (error) => setError(tradeDocumentErrorText(error)),
      )
      .finally(() => setPending(false));
  }
  const preview = data?.preview.sheets[sheet] || data?.preview.sheets[0];
  return (
    <section className="trade-editor" aria-label="高级 Excel">
      <div className="trade-toolbar">
        <span>
          版本 {document.revision} · {document.currency}
        </span>
        <Link className="btn secondary" to={documentLink(document.id)}>
          返回当前单据
        </Link>
      </div>
      {error && (
        <div className="trade-error">
          <p role="alert">{error}</p>
          <button className="btn secondary" onClick={() => setReload((value) => value + 1)}>
            重新读取预览
          </button>
        </div>
      )}
      {notice && <p role="status">{notice}</p>}
      {!data && !error && <p role="status">正在生成 Excel 预览…</p>}
      {data && options && (
        <>
          <form
            id="trade-excel-config"
            onSubmit={(event) => {
              event.preventDefault();
              save();
            }}
          >
            <fieldset disabled={pending}>
              <legend>该版本的导出配置</legend>
              <label>
                Excel 模板
                <select
                  value={options.templateId}
                  onChange={(event) => update('templateId', event.currentTarget.value)}
                >
                  {data.templates.map(({ id, name, maxItems }) => (
                    <option key={id} value={id} disabled={document.items.length > maxItems}>
                      {name}（最多 {maxItems} 行）
                    </option>
                  ))}
                </select>
              </label>
              <div className="trade-checks">
                {optionLabels.map(([key, label]) => (
                  <label key={key}>
                    <input
                      type="checkbox"
                      checked={options[key]}
                      disabled={key === 'productImages' && !current?.productImages}
                      onChange={(event) => update(key, event.currentTarget.checked)}
                    />
                    {label}
                  </label>
                ))}
              </div>
              <button className="btn primary" type="submit" disabled={!changed}>
                保存配置
              </button>
              {changed && <p>保存配置后可预览并导出。</p>}
              {data.options.productImages && !data.imagesFound && (
                <p>当前版本的商品没有可核对的已审核型号主图。</p>
              )}
            </fieldset>
          </form>
          <div className="trade-toolbar">
            {data.preview.sheets.length > 1 && (
              <label>
                工作表
                <select
                  value={sheet}
                  onChange={(event) => setSheet(Number(event.currentTarget.value))}
                >
                  {data.preview.sheets.map(({ name }, index) => (
                    <option key={name} value={index}>
                      {name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <button
              className="btn secondary"
              disabled={pending || !data.canExport || changed}
              onClick={download}
            >
              下载 Excel
            </button>
            {!data.canExport && <p>当前工作区要求此版本审批通过后才能导出 Excel。</p>}
          </div>
          {preview && <ExcelGrid sheet={preview} />}
        </>
      )}
    </section>
  );
}
