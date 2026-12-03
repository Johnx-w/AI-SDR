import { useEffect, useRef, useState, type FormEvent } from 'react';
import { X } from 'lucide-react';
import { MailKnowledgeScope } from '../components/MailKnowledgeScope';
import { connectionRequest } from '../services/socialConnections';
import type { WhatsAppProject } from './socialCommunication';

export function WhatsAppProjectEditor({
  project,
  onClose,
  onSave,
}: {
  project?: WhatsAppProject;
  onClose: () => void;
  onSave: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [name, setName] = useState(project?.name ?? '');
  const [members, setMembers] = useState(project?.members?.join('\n') ?? '');
  const [instruction, setInstruction] = useState(project?.instruction ?? '');
  const [materialIds, setMaterialIds] = useState(project?.materialIds ?? []);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setError('');
    try {
      await connectionRequest('projects', {
        id: project?.id,
        version: project?.version,
        name,
        members: [...new Set(members.split(/[\s,，]+/u).filter(Boolean))],
        instruction,
        materialIds,
      });
      onSave();
    } catch (error) {
      setError(error instanceof Error ? error.message : '项目保存失败。');
    } finally {
      setSaving(false);
    }
  }
  return (
    <dialog
      className="social-dialog social-project-editor"
      ref={dialog}
      onClose={onClose}
      aria-labelledby="whatsapp-project-title"
    >
      <header>
        <h2 id="whatsapp-project-title">{project ? '编辑项目' : '添加 WhatsApp 项目'}</h2>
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
          <label>
            项目名称
            <input required maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          <label>
            项目默认提示词
            <textarea
              rows={3}
              maxLength={4000}
              value={instruction}
              onChange={(e) => setInstruction(e.target.value)}
              placeholder="例如先直接回答，用客户的语言，控制在三句话内"
            />
          </label>
          <label>
            可查看和回复的项目成员
            <textarea
              rows={2}
              value={members}
              onChange={(e) => setMembers(e.target.value)}
              placeholder="每行填写一个工作区登录用户名"
            />
          </label>
          <fieldset aria-label="项目引用素材">
            <legend>项目引用素材</legend>
            <MailKnowledgeScope ids={materialIds} onChange={setMaterialIds} subject="此项目" />
          </fieldset>
          {error && <p role="alert">{error}</p>}
        </div>
        <footer>
          <button type="button" className="social-button" onClick={() => dialog.current?.close()}>
            取消
          </button>
          <button className="social-button social-primary" disabled={!name.trim() || saving}>
            保存项目
          </button>
        </footer>
      </form>
    </dialog>
  );
}
