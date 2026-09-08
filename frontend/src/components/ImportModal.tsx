import { useEffect, useState, useRef, DragEvent } from 'react';
import { importLesson, importFromUrl, importYouTube } from '../api/client';
import { useDarkMode } from '../hooks/useDarkMode';
import { colors, darkColors } from '../styles/tokens';

interface ImportModalProps {
  onClose: () => void;
  onSuccess: () => void;
}

const SUPPORTED_FORMATS = ['.srt', '.ass', '.epub', '.txt'];
const MAX_UPLOAD_SIZE = 10 * 1024 * 1024;
const LANGUAGES = [
  { value: 'cantonese', label: '粤语' },
  { value: 'japanese', label: '日语' },
  { value: 'german', label: '德语' },
  { value: 'italian', label: '意大利语' },
  { value: 'korean', label: '韩语' },
];

export default function ImportModal({ onClose, onSuccess }: ImportModalProps) {
  const dark = useDarkMode();
  const c = dark ? darkColors : colors;
  const [mode, setMode] = useState<'file' | 'text' | 'url' | 'youtube'>('file');
  const [file, setFile] = useState<File | null>(null);
  const [text, setText] = useState('');
  const [url, setUrl] = useState('');
  const [title, setTitle] = useState('');
  const [language, setLanguage] = useState('cantonese');
  const [dragging, setDragging] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const previousFocus = document.activeElement as HTMLElement | null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const dialog = dialogRef.current;
    const focusableSelector = [
      'button:not([disabled])',
      'input:not([disabled])',
      'select:not([disabled])',
      'textarea:not([disabled])',
      '[tabindex]:not([tabindex="-1"])',
    ].join(',');
    const firstFocusable = dialog?.querySelector<HTMLElement>(focusableSelector);
    firstFocusable?.focus();

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key !== 'Tab' || !dialog) return;

      const focusable = Array.from(dialog.querySelectorAll<HTMLElement>(focusableSelector));
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }

    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      document.body.style.overflow = previousOverflow;
      previousFocus?.focus();
    };
  }, [onClose]);

  function handleDragOver(e: DragEvent) {
    e.preventDefault();
    setDragging(true);
  }

  function handleDragLeave() {
    setDragging(false);
  }

  function handleDrop(e: DragEvent) {
    e.preventDefault();
    setDragging(false);
    const droppedFile = e.dataTransfer.files[0];
    if (droppedFile) {
      validateAndSetFile(droppedFile);
    }
  }

  function handleFileSelect(e: React.ChangeEvent<HTMLInputElement>) {
    const selected = e.target.files?.[0];
    if (selected) {
      validateAndSetFile(selected);
    }
  }

  function validateAndSetFile(f: File) {
    const ext = '.' + f.name.split('.').pop()?.toLowerCase();
    if (!SUPPORTED_FORMATS.includes(ext)) {
      setError(`不支持的文件格式。支持的格式：${SUPPORTED_FORMATS.join(', ')}`);
      setFile(null);
      return;
    }
    if (f.size > MAX_UPLOAD_SIZE) {
      setError('文件不能超过 10 MB');
      setFile(null);
      return;
    }
    setError(null);
    setFile(f);
  }

  async function handleSubmit() {
    setError(null);
    setLoading(true);

    try {
      if (mode === 'url') {
        if (!url.trim()) {
          setError('请输入网页地址');
          setLoading(false);
          return;
        }
        if (!url.startsWith('http://') && !url.startsWith('https://')) {
          setError('请输入有效的网页地址（以 http:// 或 https:// 开头）');
          setLoading(false);
          return;
        }
        await importFromUrl(url, language, title.trim() || undefined);
        onSuccess();
        return;
      }

      if (mode === 'youtube') {
        if (!url.trim()) {
          setError('请输入 YouTube 视频链接');
          setLoading(false);
          return;
        }
        if (!url.startsWith('http://') && !url.startsWith('https://')) {
          setError('请输入有效的 YouTube 链接（以 http:// 或 https:// 开头）');
          setLoading(false);
          return;
        }
        await importYouTube(url, language, title.trim() || undefined);
        onSuccess();
        return;
      }

      const formData = new FormData();
      formData.append('language', language);
      if (title.trim()) {
        formData.append('title', title.trim());
      }

      if (mode === 'file') {
        if (!file) {
          setError('请选择一个文件');
          setLoading(false);
          return;
        }
        // The backend needs the format explicitly; derive it from the extension
        // (already validated against SUPPORTED_FORMATS when the file was picked).
        const ext = file.name.split('.').pop()?.toLowerCase();
        if (!ext) {
          setError('无法识别文件格式');
          setLoading(false);
          return;
        }
        formData.append('format', ext);
        formData.append('file', file);
      } else {
        if (!text.trim()) {
          setError('请输入文本内容');
          setLoading(false);
          return;
        }
        formData.append('text', text.trim());
        formData.append('format', 'txt');
      }

      const created = await importLesson(formData);
      // Long texts are split so each part can be AI-simplified in full.
      if (created?.partCount && created.partCount > 1) {
        alert(`文本较长，已拆分为 ${created.partCount} 篇课程。`);
      }
      onSuccess();
    } catch (e: unknown) {
      const err = e as { message?: string };
      setError(err.message || '导入失败，请重试');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="import-modal-overlay" style={styles.overlay} onClick={onClose}>
      <div
        ref={dialogRef}
        className="import-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="import-modal-title"
        style={{ ...styles.modal, backgroundColor: c.bgPrimary }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="import-modal__header" style={{ ...styles.header, backgroundColor: c.bgPrimary }}>
          <h2 id="import-modal-title" style={{ ...styles.title, color: c.textPrimary }}>导入新课程</h2>
          <button className="import-modal__close" onClick={onClose} style={{ ...styles.closeBtn, color: c.textMuted }} aria-label="关闭导入窗口">✕</button>
        </div>

        {/* Mode toggle */}
        <div className="import-modal__modes" style={{ ...styles.modeToggle, borderColor: c.border }}>
          <button
            onClick={() => setMode('file')}
            aria-pressed={mode === 'file'}
            style={{
              ...styles.modeBtn,
              backgroundColor: mode === 'file' ? c.primary : c.bgTertiary,
              color: mode === 'file' ? '#fff' : c.textSecondary,
            }}
          >
            文件上传
          </button>
          <button
            onClick={() => setMode('text')}
            aria-pressed={mode === 'text'}
            style={{
              ...styles.modeBtn,
              backgroundColor: mode === 'text' ? c.primary : c.bgTertiary,
              color: mode === 'text' ? '#fff' : c.textSecondary,
            }}
          >
            粘贴文本
          </button>
          <button
            onClick={() => setMode('url')}
            aria-pressed={mode === 'url'}
            style={{
              ...styles.modeBtn,
              backgroundColor: mode === 'url' ? c.primary : c.bgTertiary,
              color: mode === 'url' ? '#fff' : c.textSecondary,
            }}
          >
            网页导入
          </button>
          <button
            onClick={() => setMode('youtube')}
            aria-pressed={mode === 'youtube'}
            style={{
              ...styles.modeBtn,
              backgroundColor: mode === 'youtube' ? c.primary : c.bgTertiary,
              color: mode === 'youtube' ? '#fff' : c.textSecondary,
            }}
          >
            YouTube
          </button>
        </div>

        {/* File upload */}
        {mode === 'file' && (
          <div
            className="import-modal__dropzone"
            style={{
              ...styles.dropZone,
              borderColor: dragging ? c.primary : c.border,
              backgroundColor: dragging ? c.primaryLight : 'transparent',
            }}
            onDragOver={handleDragOver}
            onDragLeave={handleDragLeave}
            onDrop={handleDrop}
            onClick={() => fileInputRef.current?.click()}
            onKeyDown={(event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                fileInputRef.current?.click();
              }
            }}
            role="button"
            tabIndex={0}
            aria-label={file ? `已选择 ${file.name}` : '从设备选择课程文件'}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept={SUPPORTED_FORMATS.join(',')}
              onChange={handleFileSelect}
              style={{ display: 'none' }}
            />
            {file ? (
              <p style={{ ...styles.fileName, color: c.textPrimary }}>{file.name}</p>
            ) : (
              <>
                <p style={{ ...styles.dropText, color: c.textSecondary }}>
                  <span className="import-modal__desktop-copy">拖拽文件到此处，或点击选择文件</span>
                  <span className="import-modal__mobile-copy">从手机选择文件</span>
                </p>
                <p style={{ ...styles.dropHint, color: c.textMuted }}>支持格式：{SUPPORTED_FORMATS.join(', ')}</p>
              </>
            )}
          </div>
        )}

        {/* Text paste */}
        {mode === 'text' && (
          <textarea
            className="import-modal__textarea"
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="在此粘贴学习文本..."
            style={{ ...styles.textarea, borderColor: c.border, backgroundColor: c.bgPrimary, color: c.textPrimary }}
            rows={8}
          />
        )}

        {/* URL import */}
        {mode === 'url' && (
          <div className="import-modal__field" style={styles.field}>
            <label style={{ ...styles.label, color: c.textSecondary }}>网页地址</label>
            <input
              type="url"
              inputMode="url"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://example.com/article"
              className="import-modal__input"
              style={{ ...styles.input, borderColor: c.border, backgroundColor: c.bgPrimary, color: c.textPrimary }}
            />
          </div>
        )}

        {/* YouTube import */}
        {mode === 'youtube' && (
          <>
            <div className="import-modal__field" style={styles.field}>
              <label style={{ ...styles.label, color: c.textSecondary }}>YouTube 视频链接</label>
              <input
                type="url"
                inputMode="url"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder="https://www.youtube.com/watch?v=... 或 youtu.be/..."
                className="import-modal__input"
                style={{ ...styles.input, borderColor: c.border, backgroundColor: c.bgPrimary, color: c.textPrimary }}
              />
              <p style={{ ...styles.dropHint, color: c.textMuted, marginTop: '6px' }}>
                服务端将抓取原语字幕并（若视频提供）中文字幕轨，按字幕顺序对齐成双语课程。
              </p>
            </div>
          </>
        )}

        {/* Language selector */}
        <div className="import-modal__field" style={styles.field}>
          <label style={{ ...styles.label, color: c.textSecondary }}>目标语言</label>
          <select
            value={language}
            onChange={(e) => setLanguage(e.target.value)}
            className="import-modal__input"
            style={{ ...styles.select, borderColor: c.border, backgroundColor: c.bgPrimary, color: c.textPrimary }}
          >
            {LANGUAGES.map((l) => (
              <option key={l.value} value={l.value}>{l.label}</option>
            ))}
          </select>
        </div>

        {/* Title */}
        <div className="import-modal__field" style={styles.field}>
          <label style={{ ...styles.label, color: c.textSecondary }}>标题（可选）</label>
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder={mode === 'url' ? '留空将自动从网页提取标题' : '留空将使用文件名或文本前20字'}
            className="import-modal__input"
            style={{ ...styles.input, borderColor: c.border, backgroundColor: c.bgPrimary, color: c.textPrimary }}
          />
        </div>

        {/* Error */}
        {error && <p style={{ ...styles.error, color: c.danger }}>{error}</p>}

        {/* Submit */}
        <button
          className="import-modal__submit"
          onClick={handleSubmit}
          disabled={loading}
          style={{ ...styles.submitBtn, backgroundColor: c.primary, opacity: loading ? 0.6 : 1 }}
        >
          {loading
            ? mode === 'url'
              ? '正在抓取网页...'
              : mode === 'youtube'
                ? '正在抓取字幕...'
                : '导入中...'
            : '开始导入'}
        </button>
      </div>
    </div>
  );
}

const styles: Record<string, React.CSSProperties> = {
  overlay: {
    position: 'fixed',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(0,0,0,0.5)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 1000,
  },
  modal: {
    borderRadius: '12px',
    padding: '24px',
    width: '90%',
    maxWidth: '500px',
    maxHeight: '90vh',
    overflowY: 'auto',
  },
  header: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: '20px',
  },
  title: {
    margin: 0,
    fontSize: '20px',
  },
  closeBtn: {
    background: 'none',
    border: 'none',
    fontSize: '20px',
    cursor: 'pointer',
    color: '#666',
  },
  modeToggle: {
    display: 'flex',
    gap: '0',
    marginBottom: '16px',
    border: '1px solid #ccc',
    borderRadius: '6px',
    overflow: 'hidden',
  },
  modeBtn: {
    flex: 1,
    padding: '10px',
    border: 'none',
    background: '#f5f5f5',
    cursor: 'pointer',
    fontSize: '14px',
  },
  modeBtnActive: {
    background: '#4a9eff',
    color: '#fff',
  },
  dropZone: {
    border: '2px dashed #ccc',
    borderRadius: '8px',
    padding: '30px',
    textAlign: 'center',
    cursor: 'pointer',
    marginBottom: '16px',
    transition: 'border-color 0.2s, background-color 0.2s',
  },
  dropZoneActive: {
    borderColor: '#4a9eff',
    backgroundColor: '#e8f4fd',
  },
  dropText: {
    margin: '0 0 8px',
    color: '#666',
  },
  dropHint: {
    margin: 0,
    fontSize: '12px',
    color: '#999',
  },
  fileName: {
    margin: 0,
    color: '#333',
    fontWeight: 'bold',
  },
  textarea: {
    width: '100%',
    padding: '12px',
    border: '1px solid #ccc',
    borderRadius: '6px',
    fontSize: '14px',
    resize: 'vertical',
    marginBottom: '16px',
    boxSizing: 'border-box',
  },
  field: {
    marginBottom: '16px',
  },
  label: {
    display: 'block',
    fontSize: '13px',
    color: '#666',
    marginBottom: '6px',
  },
  select: {
    width: '100%',
    padding: '8px 12px',
    border: '1px solid #ccc',
    borderRadius: '6px',
    fontSize: '14px',
  },
  input: {
    width: '100%',
    padding: '8px 12px',
    border: '1px solid #ccc',
    borderRadius: '6px',
    fontSize: '14px',
    boxSizing: 'border-box',
  },
  error: {
    color: '#d32f2f',
    fontSize: '14px',
    margin: '0 0 12px',
  },
  submitBtn: {
    width: '100%',
    padding: '12px',
    backgroundColor: '#4a9eff',
    color: '#fff',
    border: 'none',
    borderRadius: '6px',
    fontSize: '16px',
    fontWeight: 'bold',
    cursor: 'pointer',
  },
};
