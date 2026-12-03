const labelText = (text: string) =>
  text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

const businessStatements = [
  /\bwe\s+(?:(?:also|only|locally|directly|do not|don't)\s+)*(?:make|manufacture|produce|assemble|sell|supply|distribute|stock|import|export|source|measure|fit|install|provide|offer)\s+\p{L}/iu,
  /\bwe\s+are\s+(?:an?\s+|the\s+)?(?:[\p{L}-]+\s+)*?(?:manufacturer|supplier|distributor|wholesaler|retailer|installer|importer|exporter)s?\b/iu,
  /\bour\s+[^.!?;\n]+?\s+(?:use|uses|is made|are made|is manufactured|are manufactured|is assembled|are assembled)\s+\p{L}/iu,
  /\b(?:made|manufactured|produced|assembled|sewn|fabricated)\s+(?:in[- ]house|in our (?:own\s+)?(?:factory|workshop)|to order)\b/i,
  /\b(?:established|founded|operating)\s+(?:in|since)\s+\d{4}\b/i,
  /\b(?:wir\s+(?:fertigen|produzieren|montieren|liefern)|nous\s+(?:fabriquons|produisons|installons|fournissons)|fabricamos|producimos|instalamos|suministramos)\s+\p{L}/iu,
  /(?:我们|本公司|我司|本厂|由本厂)(?:自行|自主|主要|仅)?(?:生产|制造|加工|组装|销售|经销|供应|提供|安装|进口|出口)\p{Script=Han}|(?:在(?:本厂|自有(?:工厂|车间))|由(?:本厂|自有(?:工厂|车间)))(?:生产|制造|加工|组装)|(?:成立|创立)于[一二三四五六七八九〇零\d]+年/u,
];
const generalMarketing =
  /^we\s+(?:(?:provide|offer)\s+(?:the\s+)?(?:(?:best|innovative|high[- ]quality|tailored|unique)\s+)?solutions?|make\s+it\s+easy)(?:[.!?\s]+)?$/i;

export function isSubstantiveEvidenceQuote(quote?: string, titles: readonly string[] = []) {
  if (!quote) return false;
  const text = quote.normalize('NFKC').trim();
  const label = labelText(quote);
  return (
    Boolean(label) &&
    !titles.some((title) => label === labelText(title)) &&
    !generalMarketing.test(text) &&
    businessStatements.some((statement) => statement.test(text))
  );
}
