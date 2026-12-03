import { buildAssessmentDimensions } from '../domain/assessment-dimensions.mjs';
import { directionLabels } from '../domain/acquisition-products.mjs';
import { formatBeijingText, formatBeijingTime } from '../domain/date-time.mjs';
import { isSubstantiveEvidenceQuote } from '../domain/evidence-quote';
import type {
  AssessmentFact,
  AssessmentOpportunity,
  AssessmentSummary,
} from '../services/customerAssessment';
import type { TradeRecord } from '../services/leadLibrary';

export function evidenceUrl(value?: string) {
  try {
    const url = new URL(value || '');
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password
      ? url.href
      : undefined;
  } catch {
    return undefined;
  }
}

function opportunityLimitation(opportunity: AssessmentOpportunity, facts: AssessmentFact[]) {
  const has = (...kinds: string[]) => facts.some((fact) => kinds.includes(fact.kind));
  if (
    Object.values(opportunity.dimensions || {}).some((d) => d.conflict) ||
    opportunity.missing?.some((item) => /冲突|不一致/.test(item))
  )
    return '此方向的依据仍有待核实事项，先解决相关冲突，再确定适合的供货切入点。';
  if (opportunity.status === '待核实')
    return '此方向的产品或经营角色尚未核实，先核对经营关联，再确定适合的供货切入点。';
  if (has('unrelated_product', 'no_supply_role') || opportunity.status === '暂不开发')
    return '现有产品或经营角色证据不支持此方向，当前不宜据此安排供货开发。';
  if (!has('core_product', 'secondary_product', 'adjacent_product'))
    return '当前记录尚缺少能说明产品与客户经营关联的逐条依据，可先核对产品范围。';
}

function opportunityAnalysis(opportunity: AssessmentOpportunity, facts: AssessmentFact[]) {
  if (opportunity.relationship === 'potential_input')
    return `客户已经营${opportunity.basisProduct || opportunity.product || '相关成品'}，可以从${opportunity.targetProduct || '对应材料或配件'}的适用性切入。`;
  const product = opportunity.product || '相关产品';
  if (opportunity.direction === 'materials')
    return `客户已经营${product}相关材料或配件，存在同类产品供货关联，可围绕适用规格、采购形态与外部供货安排进一步沟通。`;
  if (opportunity.direction === 'samples')
    return `客户已有${product}相关样本或展示业务，可围绕产品展示用途探讨样本配套合作，具体形式与需求需在沟通中确认。`;
  return facts.some((fact) => ['specialist_supply', 'general_supply'].includes(fact.kind))
    ? `客户已经营${product}，并具备对应产品的销售或供货角色，可围绕现有经营品类探讨成品供货合作。`
    : `客户已有${product}相关业务，可作为介绍该类产品的切入点；先核实其采购或供货角色，再判断合适的合作方式。`;
}

function nextQuestion(
  opportunity: AssessmentOpportunity,
  direction: string | undefined,
  trade: TradeRecord | undefined,
) {
  if (trade && direction === 'materials')
    return '若贵司有采购安排，常用哪些规格，通常多久补货一次？';
  if (trade && direction === 'finished')
    return '若贵司有采购安排，通常选择哪些成品规格，对交付有什么要求？';
  if (opportunity.relationship === 'potential_input')
    return '这类成品由贵司自行加工，还是向供应商订购？';
  if (direction === 'materials') return '贵司是否外购这类材料或配件？';
  if (direction === 'finished') return '贵司如何安排这类成品的供货？';
  if (direction === 'samples') return '贵司目前用哪些形式向客户展示产品？';
}

const opportunityRating = (opportunity: AssessmentOpportunity) =>
  [opportunity.grade || opportunity.status || '未评级', opportunity.matchLevel]
    .filter((value, index, all) => value && all.indexOf(value) === index)
    .join(' · ');

function Opportunity({
  opportunity,
  assessment,
  profileValues,
  tradeRecords,
  onViewTradeRecord,
  showHeading = true,
}: {
  opportunity: AssessmentOpportunity;
  assessment: AssessmentSummary;
  profileValues: string[];
  tradeRecords: TradeRecord[];
  onViewTradeRecord?: (id: string) => void;
  showHeading?: boolean;
}) {
  const main =
    opportunity.direction === assessment.direction && opportunity.product === assessment.product;
  const dimensions = buildAssessmentDimensions({
    ...opportunity,
    dimensions: opportunity.dimensions || (main ? assessment.dimensions : undefined),
  });
  const facts = opportunity.facts?.length ? opportunity.facts : dimensions.flatMap((d) => d.facts);
  const keyText = (value: string) => value.trim().toLowerCase().replace(/\s+/g, ' ');
  const seen = new Set(profileValues.map(keyText));
  const seenQuotes = new Set<string>();
  const productTitles = [
    opportunity.product,
    opportunity.targetProduct,
    opportunity.basisProduct,
  ].filter((title) => title !== undefined);
  const reasons = dimensions
    .filter((d) => d.facts.length && !d.conflict)
    .sort((a, b) => ['P', 'R', 'V', 'D'].indexOf(a.key) - ['P', 'R', 'V', 'D'].indexOf(b.key))
    .map((dimension) => {
      const values = [...new Map(dimension.facts.map(({ value }) => [keyText(value), value]))]
        .filter(([key]) => key && !seen.has(key))
        .slice(0, 2);
      for (const [key] of values) seen.add(key);
      const byUrl = new Map<string, { url: string; quotes: string[] }>();
      for (const fact of dimension.facts) {
        const url = evidenceUrl(fact.source_url);
        if (!url || fact.origin === 'manual') continue;
        const source = byUrl.get(url) || { url, quotes: [] };
        const quote = fact.quote.trim();
        const key = keyText(quote);
        if (
          source.quotes.length < 2 &&
          !seenQuotes.has(key) &&
          isSubstantiveEvidenceQuote(quote, productTitles)
        ) {
          source.quotes.push(quote);
          seenQuotes.add(key);
        }
        byUrl.set(url, source);
      }
      const sources = [...byUrl.values()]
        .sort((a, b) => Number(!a.quotes.length) - Number(!b.quotes.length))
        .slice(0, 2);
      return { ...dimension, sources, values: values.map(([, value]) => value) };
    })
    .filter(
      (dimension) =>
        dimension.values.length ||
        dimension.sources.length ||
        dimension.facts.some(({ origin }) => origin === 'manual'),
    )
    .slice(0, 3);
  const linkedUrls = new Set(
    reasons.flatMap(({ sources }) =>
      sources.filter(({ quotes }) => quotes.length).map(({ url }) => url),
    ),
  );
  const potentialInput = opportunity.relationship === 'potential_input';
  const supplyDirection = potentialInput ? 'materials' : opportunity.direction;
  const supplyProduct =
    opportunity.targetProduct || (potentialInput ? undefined : opportunity.product);
  const direction =
    directionLabels[supplyDirection as keyof typeof directionLabels] ||
    supplyDirection ||
    '供货方向';
  const product = opportunity.targetProduct || opportunity.product || '产品待核实';
  const limitation = opportunityLimitation(opportunity, facts);
  const trade =
    supplyProduct && supplyDirection
      ? tradeRecords
          .filter(
            (record) => record.direction === supplyDirection && record.product === supplyProduct,
          )
          .sort((a, b) => b.date.localeCompare(a.date))[0]
      : undefined;
  const question = limitation ? undefined : nextQuestion(opportunity, supplyDirection, trade);
  return (
    <article className="profile-opportunity" aria-label={`供货机会：${direction} · ${product}`}>
      {showHeading && (
        <div className="profile-opportunity-heading">
          <h4>
            {direction} · {product}
          </h4>
          <span className="profile-opportunity-rating">{opportunityRating(opportunity)}</span>
        </div>
      )}
      <p className="profile-opportunity-analysis">
        <strong>供货分析：</strong>
        {limitation || opportunityAnalysis(opportunity, facts)}
      </p>
      {reasons.length > 0 && (
        <ul className="profile-opportunity-reasons">
          {reasons.map((dimension) => {
            const excerpts = dimension.sources.filter(({ quotes }) => quotes.length);
            const fallback = dimension.sources.filter(({ url, quotes }) => {
              if (quotes.length || linkedUrls.has(url)) return false;
              linkedUrls.add(url);
              return true;
            });
            const manual = dimension.facts.filter(({ origin }) => origin === 'manual');
            if (!dimension.values.length && !manual.length && !excerpts.length && !fallback.length)
              return null;
            return (
              <li key={dimension.key}>
                {dimension.values.length > 0 && (
                  <p>
                    <strong>
                      {['P', 'R'].includes(dimension.key) ? dimension.conclusion : '补充经营特征'}
                    </strong>
                    ：{formatBeijingText(dimension.values.join('；'))}
                  </p>
                )}
                {manual.map((fact, index) => (
                  <small className="profile-manual-source" key={index}>
                    人工确认{fact.confirmedBy && ' · ' + fact.confirmedBy}
                    {fact.confirmedAt && ' · ' + formatBeijingTime(fact.confirmedAt)}
                  </small>
                ))}
                {excerpts.length > 0 && (
                  <details className="profile-evidence">
                    <summary>查看依据 · {dimension.name}</summary>
                    {excerpts.map(({ quotes, url }) => (
                      <div className="profile-source" key={url}>
                        {quotes.map((quote) => (
                          <blockquote key={quote}>{quote}</blockquote>
                        ))}
                        <a href={url} target="_blank" rel="noopener noreferrer">
                          查看出处 ↗
                        </a>
                      </div>
                    ))}
                  </details>
                )}
                {fallback.map(({ url }) => (
                  <a
                    key={url}
                    href={url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="prospect-website-link"
                  >
                    查看出处 ↗
                  </a>
                ))}
              </li>
            );
          })}
        </ul>
      )}
      {trade && (
        <div className="profile-trade-evidence">
          <strong>历史贸易记录</strong>
          <span>{[trade.date, trade.role, trade.description].filter(Boolean).join(' · ')}</span>
          {onViewTradeRecord && (
            <button className="text-link" onClick={() => onViewTradeRecord(trade.id)} type="button">
              查看记录
            </button>
          )}
        </div>
      )}
      {question && (
        <p className="profile-next-question">
          <strong>建议确认</strong> {question}
        </p>
      )}
      {opportunity.missing
        ?.filter((item) => /冲突|强制|不一致|必需/.test(item))
        .map((item) => (
          <p className="profile-opportunity-limitation" key={item}>
            {item}
          </p>
        ))}
    </article>
  );
}

export function ProfileOpportunities({
  assessment,
  profileValues,
  tradeRecords = [],
  onViewTradeRecord,
}: {
  assessment: AssessmentSummary;
  profileValues: string[];
  tradeRecords?: TradeRecord[];
  onViewTradeRecord?: (id: string) => void;
}) {
  const opportunities: AssessmentOpportunity[] = assessment.opportunities?.length
    ? [...assessment.opportunities]
    : [assessment];
  const mainIndex = opportunities.findIndex(
    (o) => o.direction === assessment.direction && o.product === assessment.product,
  );
  if (mainIndex > 0) opportunities.unshift(...opportunities.splice(mainIndex, 1));
  if (mainIndex < 0 && assessment.product) opportunities.unshift(assessment);
  return (
    <div className="profile-opportunities">
      {opportunities.map((opportunity, index) =>
        index === 0 ? (
          <Opportunity
            key={`${opportunity.direction}-${opportunity.product}`}
            opportunity={{
              ...opportunity,
              dimensions:
                opportunity.dimensions ||
                (opportunity.product === assessment.product &&
                opportunity.direction === assessment.direction
                  ? assessment.dimensions
                  : undefined),
              targetProduct:
                opportunity.targetProduct ||
                (opportunity.relationship === 'potential_input' &&
                opportunity.product === assessment.product &&
                opportunity.direction === assessment.direction
                  ? assessment.supplyOpportunity?.targetProduct
                  : undefined),
            }}
            assessment={assessment}
            profileValues={profileValues}
            tradeRecords={tradeRecords}
            onViewTradeRecord={onViewTradeRecord}
          />
        ) : (
          <details
            className="profile-other-opportunity"
            key={`${opportunity.direction}-${opportunity.product}`}
          >
            <summary>
              {opportunity.relationship === 'potential_input'
                ? '材料配件'
                : directionLabels[opportunity.direction as keyof typeof directionLabels] ||
                  opportunity.direction}{' '}
              · {opportunity.targetProduct || opportunity.product}{' '}
              <span>{opportunityRating(opportunity)}</span>
            </summary>
            <Opportunity
              opportunity={opportunity}
              assessment={assessment}
              profileValues={profileValues}
              tradeRecords={tradeRecords}
              onViewTradeRecord={onViewTradeRecord}
              showHeading={false}
            />
          </details>
        ),
      )}
    </div>
  );
}

export function assessmentLimitations(assessment?: AssessmentSummary | null) {
  return [
    ...new Set(
      [
        assessment?.incompleteReason || '',
        ...(assessment?.evidenceReason || '')
          .split('\n')
          .filter((line) => /^(?:本轮)?研究限制[:：]/.test(line))
          .map((line) => line.replace(/^(?:本轮)?研究限制[:：]\s*/, '')),
      ]
        .flatMap((value) => value.split(/[；;]/))
        .map((value) =>
          /^(?:本次仅按新规则重算|仅用已保存事实按)/.test(value)
            ? '沿用已有官网证据重算，本次未重新抓取官网。'
            : value.trim(),
        )
        .filter(Boolean),
    ),
  ];
}
