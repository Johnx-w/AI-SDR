import { useState } from 'react';
import { ArrowUpRight } from 'lucide-react';
import { Empty } from './ui';
import type { Prospect } from '../services/leadLibrary';
import './WebsiteEvidencePanel.css';

export function WebsiteEvidencePanel({
  cards,
  loading,
}: {
  cards?: Prospect['websiteProductEvidence'];
  loading?: boolean;
}) {
  const [failed, setFailed] = useState<string[]>([]);
  if (loading)
    return (
      <p className="muted" role="status">
        正在读取官网产品证据…
      </p>
    );
  if (!cards?.length)
    return <Empty title="尚无可核对的官网产品证据" detail="有明确品类和官网出处时会在这里展示。" />;

  return (
    <section className="website-evidence-list" aria-label="官网证据">
      {cards.map((card) => {
        const pictures = card.images.filter(({ url }) => !failed.includes(url));
        return (
          <article className="website-evidence-page" key={card.sourceUrl + card.summary}>
            <header>
              <h3>{card.summary}</h3>
              <a href={card.sourceUrl} target="_blank" rel="noopener noreferrer">
                官网出处 <ArrowUpRight size={13} aria-hidden="true" />
              </a>
            </header>
            {!!pictures.length && (
              <div className="website-evidence-images">
                {pictures.map((image) => (
                  <figure key={image.url}>
                    <a
                      href={image.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label={'放大图片 · ' + image.caption}
                    >
                      <img
                        src={image.url}
                        alt={image.caption}
                        loading="lazy"
                        referrerPolicy="no-referrer"
                        onError={() => setFailed((values) => [...values, image.url])}
                      />
                    </a>
                    <figcaption>{image.caption}</figcaption>
                  </figure>
                ))}
              </div>
            )}
            <details>
              <summary>查看原文</summary>
              {card.quotes.map((quote) => (
                <blockquote key={quote}>{quote}</blockquote>
              ))}
            </details>
          </article>
        );
      })}
    </section>
  );
}
