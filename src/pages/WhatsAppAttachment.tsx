import { useRef, useState } from 'react';
import { Download, X } from 'lucide-react';
import { connectionRequest } from '../services/socialConnections';
import type { MessageMedia } from './socialCommunication';

export function WhatsAppAttachment({
  thread,
  media,
  onRetry,
  connected,
  linked,
}: {
  connected: boolean;
  linked: boolean;
  thread: number;
  media: MessageMedia;
  onRetry: () => void;
}) {
  const { mime, name, state, size } = media;
  const path = 'threads/' + thread + '/media/' + media.id;
  const url = '/api/v1/social/connections/' + path;
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<{
    text?: string;
    image?: string;
    pages?: number;
    page: number;
  }>();
  const dialog = useRef<HTMLDialogElement>(null);
  const image = mime.startsWith('image/');
  const video = mime.startsWith('video/');
  const audio = mime.startsWith('audio/');
  async function retry() {
    setNotice('');
    setBusy(true);
    setError('');
    try {
      if (state === 'missing') {
        await connectionRequest('threads/' + thread + '/history', { attachment: media.id });
        setNotice('已请求同步。如果 WhatsApp 仍提供原件，收到后会自动显示。');
      } else await connectionRequest(path + '/retry', {});
      onRetry();
    } catch (e) {
      setError(e instanceof Error ? e.message : '暂时无法重试');
    } finally {
      setBusy(false);
    }
  }
  async function open(page = 1) {
    dialog.current?.showModal();
    if (image) {
      setPreview({ page });
      return;
    }
    setBusy(true);
    setError('');
    try {
      const data = await connectionRequest(path + '/preview?page=' + page, {});
      if (dialog.current?.open) setPreview({ ...data, page });
    } catch {
      setError('无法预览此文档，请下载原件查看。');
    } finally {
      setBusy(false);
    }
  }
  if (state !== 'ready')
    return (
      <div className="social-attachment" role="status">
        <span>{state === 'missing' ? '此消息未保存原件。' : name}</span>
        {state === 'pending' ? (
          '正在获取附件…'
        ) : state === 'large' ? (
          '附件超过保存上限，请在手机查看。'
        ) : (
          <>
            <span>
              {notice ||
                error ||
                (!connected
                  ? '请在手机查看，或在号码重新连接后尝试获取。'
                  : state === 'missing'
                    ? '请在手机查看。'
                    : '暂时无法获取附件，原件可能已过期。')}
            </span>
            {connected && (state !== 'missing' || linked) && (
              <button
                className="social-button"
                type="button"
                disabled={busy}
                onClick={() => void retry()}
              >
                {state === 'missing' ? '尝试同步原件' : '重新获取'}
              </button>
            )}
          </>
        )}
      </div>
    );
  const failed = () => setError('浏览器无法显示此附件，请下载原件查看。');
  const download = (
    <a href={url + '?download=1'} download={name}>
      <Download size={14} />
      下载原件
    </a>
  );
  return (
    <div className="social-attachment">
      {image && (
        <button
          className="social-photo"
          type="button"
          aria-label="查看大图"
          onClick={() => void open()}
        >
          <img src={url} alt={name} loading="lazy" onError={failed} />
        </button>
      )}
      {video && (
        <video
          src={url}
          aria-label={name}
          controls
          playsInline
          preload="metadata"
          onError={failed}
        />
      )}
      {audio && <audio src={url} aria-label={name} controls preload="none" onError={failed} />}
      {!image && !video && !audio && (
        <>
          <b>{name}</b>
          {mime !== 'application/octet-stream' && (
            <button
              type="button"
              className="social-button"
              disabled={busy}
              onClick={() => void open()}
            >
              {mime.includes('openxmlformats') ? '预览文档文字' : '预览文档'}
            </button>
          )}
        </>
      )}
      {error && <span role="status">{error}</span>}
      <div className="social-file-links">
        {download}
        {size &&
          (size >= 1048576 ? (size / 1048576).toFixed(1) + ' MB' : Math.ceil(size / 1024) + ' KB')}
      </div>
      <dialog
        ref={dialog}
        className="social-dialog social-file-dialog"
        aria-label="附件预览"
        onClose={() => setPreview(undefined)}
      >
        <header>
          <b>{name}</b>
          {download}
          <button
            type="button"
            className="social-icon-button"
            aria-label="关闭预览"
            onClick={() => dialog.current?.close()}
          >
            <X size={18} />
          </button>
        </header>
        {busy && <p role="status">正在加载预览…</p>}
        {error && <p role="status">{error}</p>}
        {image && preview && <img src={url} alt={name} />}
        {preview?.image && (
          <img src={'data:image/png;base64,' + preview.image} alt={'第 ' + preview.page + ' 页'} />
        )}
        {preview?.text && <pre>{preview.text}</pre>}
        {preview?.pages && preview.pages > 1 && (
          <footer>
            <button
              type="button"
              className="social-button"
              disabled={busy || preview.page === 1}
              onClick={() => void open(preview.page - 1)}
            >
              上一页
            </button>
            {preview.page} / {preview.pages}
            <button
              type="button"
              className="social-button"
              disabled={busy || preview.page === preview.pages}
              onClick={() => void open(preview.page + 1)}
            >
              下一页
            </button>
          </footer>
        )}
      </dialog>
    </div>
  );
}
