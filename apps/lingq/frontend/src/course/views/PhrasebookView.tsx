// 生词簿：从 public/js/views/phrasebook.js 移植。
import { useEffect, useState } from 'react';
import { fetchProgress, postPhrase } from '../api/api';
import { setProgress, getState } from '../store/store';
import { SpeakerButton } from '../components/SpeakerButton';
import { toast } from '../components/ToastHost';
import type { Phrase } from '../types';

function EmptyState() {
  return (
    <div className="empty">
      <div className="big">❐</div>
      <b>生词簿还是空的</b>
      <p>在课程里点「收藏」，词语就会出现在这里。</p>
      <p style={{ marginTop: '14px' }}><a className="btn btn-primary" href="#/">去学习</a></p>
    </div>
  );
}

export function PhrasebookView() {
  const [phrases, setPhrases] = useState<Phrase[] | null>(null);

  useEffect(() => {
    let alive = true;
    (async () => {
      const { progress } = await fetchProgress();
      if (progress) setProgress(progress);
      if (alive) setPhrases(getState().progress?.phrases || []);
    })();
    return () => { alive = false; };
  }, []);

  const page = (
    <div className="page">
      <div style={{ marginBottom: '18px' }}>
        <a className="mini-btn" href="#/">← 返回首页</a>
      </div>
      <h1 className="page-title">生词簿</h1>
      {phrases === null ? null : phrases.length === 0 ? <EmptyState /> : (
        <div className="phrase-grid">
          {phrases.map((phrase) => {
            const state = getState();
            const course = state.courses.find((c) => c.id === phrase.courseId);
            const lang = course?.speechLang || 'ja-JP';
            return (
              <div className="phrase-card" key={phrase.id || phrase.text}>
                <div className="img">{phrase.scene}</div>
                <b>{phrase.text}</b>
                <small>{`${course?.flag || ''} ${course?.name || phrase.courseId}`}</small>
                <div className="row">
                  <SpeakerButton text={phrase.text} lang={lang} settings={state.settings} />
                  <button
                    className="mini-btn danger"
                    onClick={async () => {
                      const p = await postPhrase('remove', phrase);
                      if (p) {
                        setProgress(p);
                        setPhrases(getState().progress?.phrases || []);
                        toast('已移除', 'ok');
                      }
                    }}
                  >
                    移除
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
  return page;
}

export default PhrasebookView;
