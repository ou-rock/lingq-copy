import { useEffect, useState, useRef, DragEvent } from 'react';
import {
  generateMaterial, importFromUrl, importLesson, importMaterialText, MATERIAL_LEVELS,
  type LessonSummary, type MaterialLevel,
} from '../api/client';
import { useDarkMode } from '../hooks/useDarkMode';
import { colors, darkColors } from '../styles/tokens';

interface ImportModalProps {
  onClose: () => void;
  onSuccess: (material: LessonSummary) => void;
}

const SUPPORTED_FORMATS = ['.srt', '.ass', '.epub', '.txt'];
const HTML_FORMATS = ['.html', '.htm'];
const MODES = [
  { id: 'file', label: '文件' },
  { id: 'text', label: '手动输入' },
  { id: 'url', label: '网页' },
  { id: 'html', label: 'HTML' },
  { id: 'ai', label: 'AI 生成' },
] as const;
type ImportMode = (typeof MODES)[number]['id'];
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
  const [mode, setMode] = useState<ImportMode>('file');
  const [file, setFile] = useState<File | null>(null);
  const [text, setText] = useState('');
  const [url, setUrl] = useState('');
  const [html, setHtml] = useState('');
  const [prompt, setPrompt] = useState('');
  const [title, setTitle] = useState('');
  const [language, setLanguage] = useState('cantonese');
  const [level, setLevel] = useState<MaterialLevel>('unknown');
  const formats = mode === 'html' ? HTML_FORMATS : SUPPORTED_FORMATS;
  const [dragging, setDragging] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const submissionKey = useRef('');
  useEffect(() => {
    submissionKey.current = '';
  }, [mode, file, text, url, html, prompt, title, language, level]);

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
    if (!formats.includes(ext)) {
      setError(`不支持的文件格式。支持的格式：${formats.join(', ')}`);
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

  function changeMode(next: ImportMode) {
    if (next === mode) return;
    setMode(next);
    setFile(null);
    setError(null);
  }

  async function handleSubmit() {
    setError(null);
    const chosenTitle = title.trim() || undefined;
    setLoading(true);
    try {
      if (!submissionKey.current) {
        submissionKey.current = Array.from(crypto.getRandomValues(new Uint8Array(16)),
          byte => byte.toString(16).padStart(2, '0')).join('');
      }
      const key = submissionKey.current;
      let created: LessonSummary;
      if (mode === 'url') {
        const address = url.trim();
        if (!/^https?:\/\//i.test(address)) throw new Error('请输入以 http:// 或 https:// 开头的网页地址');
        created = await importFromUrl(address, language, chosenTitle, level, key);
      } else if (mode === 'ai') {
        const topic = prompt.trim();
        if (!topic) throw new Error('请输入 AI 素材主题');
        created = await generateMaterial(topic, language, chosenTitle, level, key);
      } else if (mode === 'text' || (mode === 'html' && !file)) {
        const body = (mode === 'html' ? html : text).trim();
        if (!body) throw new Error(mode === 'html' ? '请上传 HTML 文件或粘贴源码' : '请输入学习文本');
        created = await importMaterialText(mode === 'html' ? 'html' : 'txt', body, language, chosenTitle, level, key);
      } else {
        if (!file) throw new Error('请选择一个文件');
        const extension = file.name.split('.').pop()?.toLowerCase();
        if (!extension) throw new Error('无法识别文件格式');
        const formData = new FormData();
        formData.append('language', language);
        formData.append('level', level);
        if (chosenTitle) formData.append('title', chosenTitle);
        formData.append('format', mode === 'html' ? 'html' : extension);
        formData.append('file', file);
        created = await importLesson(formData, key);
      }

      onSuccess(created);
    } catch (error: unknown) {
      clientFailed('import', 'import_lesson', error);
      setError((error as { message?: string }).message || '添加失败，请重试');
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
          <h2 id="import-modal-title" style={{ ...styles.title, color: c.textPrimary }}>导入课程</h2>
          <button className="import-modal__close" onClick={onClose} style={{ ...styles.closeBtn, color: c.textMuted }} aria-label="关闭导入窗口">✕</button>
        </div>

        {/* Mode toggle */}
        <div className="import-modal__modes" style={{ ...styles.modeToggle, borderColor: c.border }}>
          {MODES.map(({ id, label }) => (
            <button
              key={id}
              onClick={() => changeMode(id)}
              aria-pressed={mode === id}
              disabled={loading}
              style={{
                ...styles.modeBtn,
                backgroundColor: mode === id ? c.primary : c.bgTertiary,
                color: mode === id ? '#fff' : c.textSecondary,
              }}
            >
              {label}
            </button>
          ))}
        </div>

        {/* File upload */}
        {(mode === 'file' || mode === 'html') && (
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
            aria-label={file ? `已选择 ${file.name}` : mode === 'html' ? '从设备选择 HTML 文件' : '从设备选择课程文件'}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept={formats.join(',')}
              onChange={handleFileSelect}
              style={{ display: 'none' }}
            />
            {file ? (
              <p style={{ ...styles.fileName, color: c.textPrimary }}>{file.name}</p>
            ) : (
              <>
                <p style={{ ...styles.dropText, color: c.textSecondary }}>
                  <span className="import-modal__desktop-copy">拖入或选择文件</span>
                  <span className="import-modal__mobile-copy">选择文件</span>
                </p>
                <p style={{ ...styles.dropHint, color: c.textMuted }}>支持格式：{formats.join(', ')}</p>
              </>
            )}
          </div>
        )}

        {/* Text paste */}
        {mode === 'text' && (
          <textarea
            className="import-modal__textarea"
            aria-label="学习文本"
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="粘贴正文"
            style={{ ...styles.textarea, borderColor: c.border, backgroundColor: c.bgPrimary, color: c.textPrimary }}
            rows={8}
          />
        )}

        {/* URL import */}
        {mode === 'url' && (
          <div className="import-modal__field" style={styles.field}>
            <label htmlFor="import-url" style={{ ...styles.label, color: c.textSecondary }}>网页地址</label>
            <input
              type="url"
              id="import-url"
              inputMode="url"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://example.com/article"
              className="import-modal__input"
              style={{ ...styles.input, borderColor: c.border, backgroundColor: c.bgPrimary, color: c.textPrimary }}
            />
          </div>
        )}

        {mode === 'html' && !file && (
          <textarea
            className="import-modal__textarea"
            aria-label="HTML 源码"
            value={html}
            onChange={event => setHtml(event.target.value)}
            placeholder="或粘贴 HTML 源码"
            style={{ ...styles.textarea, borderColor: c.border, backgroundColor: c.bgPrimary, color: c.textPrimary }}
            rows={5}
          />
        )}

        {mode === 'ai' && (
          <textarea
            className="import-modal__textarea"
            aria-label="AI 素材主题"
            value={prompt}
            onChange={event => setPrompt(event.target.value)}
            placeholder="例如：在图书馆借一本书"
            maxLength={1000}
            style={{ ...styles.textarea, borderColor: c.border, backgroundColor: c.bgPrimary, color: c.textPrimary }}
            rows={5}
          />
        )}

        {/* Language selector */}
        <div className="import-modal__field" style={styles.field}>
          <label htmlFor="import-language" style={{ ...styles.label, color: c.textSecondary }}>目标语言</label>
          <select
            id="import-language"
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

        <div className="import-modal__field" style={styles.field}>
          <label htmlFor="import-level" style={{ ...styles.label, color: c.textSecondary }}>级别</label>
          <select
            id="import-level"
            value={level}
            onChange={event => setLevel(event.target.value as MaterialLevel)}
            className="import-modal__input"
            style={{ ...styles.select, borderColor: c.border, backgroundColor: c.bgPrimary, color: c.textPrimary }}
          >
            {MATERIAL_LEVELS.map(value => <option key={value} value={value}>{value === 'unknown' ? '未分级' : value}</option>)}
          </select>
        </div>

        {/* Title */}
        <div className="import-modal__field" style={styles.field}>
          <label htmlFor="import-title" style={{ ...styles.label, color: c.textSecondary }}>标题（可选）</label>
          <input
            id="import-title"
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            maxLength={100}
            placeholder="留空自动填写"
            className="import-modal__input"
            style={{ ...styles.input, borderColor: c.border, backgroundColor: c.bgPrimary, color: c.textPrimary }}
          />
        </div>

        {/* Error */}
        {error && <p role="alert" style={{ ...styles.error, color: c.danger }}>{error}</p>}

        {/* Submit */}
        <button
          className="import-modal__submit"
          onClick={handleSubmit}
          disabled={loading}
          style={{ ...styles.submitBtn, backgroundColor: c.primary, opacity: loading ? 0.6 : 1 }}
        >
          {loading ? (mode === 'ai' ? '生成中…' : '导入中…') : (mode === 'ai' ? '生成并添加' : '导入')}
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
    flexWrap: 'wrap',
    gap: '0',
    marginBottom: '16px',
    border: '1px solid #ccc',
    borderRadius: '6px',
    overflow: 'hidden',
  },
  modeBtn: {
    flex: '1 1 auto',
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
import { clientFailed } from '../utils/client-log';
