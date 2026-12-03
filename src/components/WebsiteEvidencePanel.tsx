import { useState } from 'react';
import { ArrowUpRight } from 'lucide-react';
import { isSubstantiveEvidenceQuote } from '../domain/evidence-quote';
import { translatedProduct } from '../domain/website-evidence.mjs';
import type { AssessmentSummary } from '../services/customerAssessment';
import type { Prospect } from '../services/leadLibrary';
import { evidenceUrl } from './ProfileOpportunities';
import './WebsiteEvidencePanel.css';

type EvidenceCards = NonNullable<Prospect['websiteProductEvidence']>;
type ProductPicture = EvidenceCards[number]['images'][number];
type ProfileProduct = {
  name: string;
  services?: string[];
  source?: string;
  image?: ProductPicture;
};

const key = (name: string) => translatedProduct(name).normalize('NFKC').toLocaleLowerCase();

function ProductPhoto({ image, onError }: { image: ProductPicture; onError: () => void }) {
  const url = evidenceUrl(image.url);
  if (!url) return null;
  return (
    <a
      className="website-product-photo"
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={'放大图片 · ' + image.caption}
    >
      <img
        src={url}
        alt={image.caption}
        loading="lazy"
        referrerPolicy="no-referrer"
        onError={onError}
      />
    </a>
  );
}

function ProductName({ name, source, services }: ProfileProduct) {
  return (
    <span className="website-product-name">
      {source ? (
        <a
          href={source}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={name + ' · 官网出处'}
        >
          {name} <ArrowUpRight size={12} aria-hidden="true" />
        </a>
      ) : (
        name
      )}
      {!!services?.length && <small>{services.join('、')}</small>}
    </span>
  );
}

export function ProfileProducts({
  products,
  cards,
  loading,
  onViewWebsite,
}: {
  products: string[];
  cards?: EvidenceCards;
  loading?: boolean;
  onViewWebsite?: () => void;
}) {
  const [failed, setFailed] = useState<string[]>([]);
  const byName = new Map<string, ProfileProduct>(products.map((name) => [key(name), { name }]));
  for (const card of cards || []) {
    const source = evidenceUrl(card.sourceUrl);
    if (!source) continue;
    for (const product of card.products || []) {
      const id = key(product.name);
      if (!id) continue;
      const current = byName.get(id);
      const image = card.images.find(
        (item) =>
          item.url === product.imageUrl && !failed.includes(item.url) && evidenceUrl(item.url),
      );
      // Keep service claims and their source together, even when the photo came from another page.
      const keepServiceSource = current?.services?.length && !product.services.length;
      byName.set(id, {
        name: current?.name || product.name,
        source: keepServiceSource ? current.source : source,
        services: keepServiceSource ? current.services : product.services,
        image: current?.image || image,
      });
    }
  }
  const all = [...byName.values()];
  const featured = all.filter(({ image }) => image).slice(0, 2);
  const unfeatured = all.filter((product) => !featured.includes(product));
  const visible = 6 - featured.length;
  return (
    <section className="profile-products" aria-label="主营产品与服务">
      <header className="website-products-heading">
        <h3>主营产品与服务</h3>
        {!!cards?.length && onViewWebsite && (
          <button className="text-link" type="button" onClick={onViewWebsite}>
            查看官网资料
          </button>
        )}
      </header>
      {featured.length > 0 && (
        <div className="website-evidence-images website-products-preview">
          {featured.map((product) => {
            const image = product.image!;
            return (
              <figure key={product.name}>
                <ProductPhoto
                  image={image}
                  onError={() => setFailed((values) => [...values, image.url])}
                />
                <figcaption>
                  <ProductName {...product} />
                </figcaption>
              </figure>
            );
          })}
        </div>
      )}
      {unfeatured.length > 0 && (
        <div className="website-product-tags">
          {unfeatured.slice(0, visible).map((product) => (
            <ProductName key={product.name} {...product} />
          ))}
        </div>
      )}
      {unfeatured.length > visible && (
        <details className="profile-more-products">
          <summary>查看全部产品（{all.length}）</summary>
          <div className="website-product-tags">
            {unfeatured.slice(visible).map((product) => (
              <ProductName key={product.name} {...product} />
            ))}
          </div>
        </details>
      )}
      {!all.length &&
        (loading ? (
          <p className="profile-empty" role="status">
            正在读取产品资料…
          </p>
        ) : (
          <p className="profile-empty">尚无已核实产品</p>
        ))}
    </section>
  );
}

export function WebsiteEvidencePanel({
  cards,
  loading,
  assessment,
}: {
  cards?: EvidenceCards;
  loading?: boolean;
  assessment?: AssessmentSummary | null;
}) {
  const [failed, setFailed] = useState<string[]>([]);
  if (loading)
    return (
      <p className="muted" role="status">
        正在读取官网资料…
      </p>
    );
  if (!cards?.length) return <p className="profile-empty">尚无可核对的官网产品资料。</p>;

  const opportunityQuotes = new Set(
    [assessment, ...(assessment?.opportunities || [])].flatMap((opportunity) =>
      Object.values(opportunity?.dimensions || {}).flatMap((dimension) =>
        dimension.conflict
          ? []
          : (dimension.facts || [])
              .filter((fact) => fact.origin !== 'manual' && evidenceUrl(fact.source_url))
              .map((fact) => fact.quote?.trim()),
      ),
    ),
  );
  return (
    <div className="website-evidence-list">
      {cards.map((card) => {
        const source = evidenceUrl(card.sourceUrl);
        const pictures = card.images.filter(({ url }) => evidenceUrl(url) && !failed.includes(url));
        const titles = card.products?.map(({ name }) => name);
        const quotes = card.quotes.filter(
          (quote) =>
            !opportunityQuotes.has(quote.trim()) && isSubstantiveEvidenceQuote(quote, titles),
        );
        return (
          <article className="website-evidence-page" key={card.sourceUrl + card.summary}>
            <header>
              <h4>{card.summary}</h4>
              {source && (
                <a href={source} target="_blank" rel="noopener noreferrer">
                  官网出处 <ArrowUpRight size={13} aria-hidden="true" />
                </a>
              )}
            </header>
            {!!pictures.length && (
              <div className="website-evidence-images">
                {pictures.map((image) => (
                  <figure key={image.url}>
                    <ProductPhoto
                      image={image}
                      onError={() => setFailed((values) => [...values, image.url])}
                    />
                    <figcaption>{image.caption}</figcaption>
                  </figure>
                ))}
              </div>
            )}
            {!!quotes.length && (
              <details className="website-evidence-quotes">
                <summary>查看原文</summary>
                {quotes.map((quote) => (
                  <blockquote key={quote}>{quote}</blockquote>
                ))}
              </details>
            )}
          </article>
        );
      })}
    </div>
  );
}
