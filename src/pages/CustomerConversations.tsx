import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import './CustomerConversations.css';

const home = '/app/accounts/1/dashboard';

function validRoute(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    /^\/app\/accounts\/1\/(?!\/)[a-z]/.test(value) &&
    !value.includes('\\') &&
    !value.includes('..')
  );
}

export function CustomerConversations() {
  const [params, setParams] = useSearchParams();
  const frame = useRef<HTMLIFrameElement>(null);
  const desk = params.get('desk');
  const route = validRoute(desk) ? desk : home;
  const [src] = useState(() => '/chatwoot-preview/?' + new URLSearchParams({ desk: route }));

  function syncRoute() {
    frame.current?.contentWindow?.postMessage(
      { type: 'chatwoot-preview-navigate', route },
      window.location.origin,
    );
  }

  useEffect(() => {
    const receive = (event: MessageEvent) => {
      if (
        event.source !== frame.current?.contentWindow ||
        event.origin !== window.location.origin ||
        event.data?.type !== 'chatwoot-preview-route' ||
        !validRoute(event.data.route) ||
        event.data.route === route
      )
        return;
      const next = new URLSearchParams(params);
      if (event.data.route === home) next.delete('desk');
      else next.set('desk', event.data.route);
      setParams(next);
    };
    window.addEventListener('message', receive);
    syncRoute();
    return () => window.removeEventListener('message', receive);
  });

  return (
    <iframe
      ref={frame}
      title="客户会话工作区"
      className="customer-conversations-frame"
      src={src}
      sandbox="allow-scripts allow-same-origin"
      onLoad={syncRoute}
    />
  );
}
