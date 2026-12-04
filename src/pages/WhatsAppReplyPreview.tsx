import { useEffect, useRef, useState, type FormEvent } from 'react';
import { X } from 'lucide-react';
import { connectionRequest } from '../services/socialConnections';
import type { Inbox } from './socialCommunication';

type Result = {
  outcome: 'reply' | 'handoff' | 'unavailable';
  body: string;
  reason?: string;
  sources: { file?: string; ref?: string }[];
};

export function WhatsAppReplyPreview({ inbox, onClose }: { inbox: Inbox; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const request = useRef<AbortController | null>(null);
  const [question, setQuestion] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result>();
  const [error, setError] = useState('');
  useEffect(() => {
    dialog.current?.showModal();
    return () => request.current?.abort();
  }, []);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || !question.trim()) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setResult(undefined);
    setError('');
    try {
      const data = await connectionRequest(
        'inboxes/' + encodeURIComponent(inbox.id) + '/preview',
        { question: question.trim() },
        controller.signal,
      );
      if (!controller.signal.aborted) setResult(data);
    } catch (e) {
      if (!controller.signal.aborted)
        setError(e instanceof Error ? e.message : '试聊失败，请重试。');
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  return (
    <dialog
      className="social-dialog"
      ref={dialog}
      onClose={onClose}
      aria-labelledby="wa-preview-title"
    >
      <header>
        <div>
          <h2 id="wa-preview-title">WhatsApp 试聊</h2>
          <p>
            {inbox.name} · {inbox.account}
          </p>
        </div>
        <button
          type="button"
          className="social-icon-button"
          aria-label="关闭"
          onClick={() => dialog.current?.close()}
        >
          <X size={18} />
        </button>
      </header>
      <form onSubmit={submit}>
        <div className="social-dialog-fields">
          <p>使用此号码已保存的素材和语气，试聊不会向客户发送消息。</p>
          <label>
            客户问题
            <textarea
              rows={3}
              maxLength={4000}
              required
              value={question}
              disabled={busy}
              onChange={(e) => {
                setQuestion(e.target.value);
                setError('');
                setResult(undefined);
              }}
            />
          </label>
          {error && <p role="alert">{error}</p>}
          {result && (
            <div className="social-whatsapp-draft" role="status">
              <strong>
                {result.outcome === 'reply'
                  ? '回复预览'
                  : result.outcome === 'handoff'
                    ? '将转人工'
                    : '试聊暂不可用'}
              </strong>
              {result.body && <p>{result.body}</p>}
              {result.reason && <p>{result.reason}</p>}
              {result.sources.length > 0 && (
                <details>
                  <summary>查看回复依据</summary>
                  <ul>
                    {result.sources.map((source, index) => (
                      <li key={index}>{[source.file, source.ref].filter(Boolean).join(' · ')}</li>
                    ))}
                  </ul>
                </details>
              )}
            </div>
          )}
        </div>
        <footer>
          <button className="social-button social-primary" disabled={busy || !question.trim()}>
            {busy ? '正在生成…' : '生成试聊回复'}
          </button>
        </footer>
      </form>
    </dialog>
  );
}
