import { useEffect, useState } from 'react';
import type { Study } from '../core/types';
import { useApp } from './App';

const formatDate = (time: number) =>
  new Date(time).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' });

export function HistoryScreen() {
  const { db, openStudy, setTab, deleteStudy, dataVersion } = useApp();
  const [studies, setStudies] = useState<Study[] | null>(null);

  useEffect(() => void db.listStudies().then(setStudies), [db, dataVersion]);

  if (!studies) return null;
  if (studies.length === 0) {
    return (
      <div className="empty">
        <h1>History</h1>
        <p>Passages you study are saved here, and they open without using a request.</p>
        <button type="button" className="primary" onClick={() => setTab('study')}>
          Study a passage
        </button>
      </div>
    );
  }

  return (
    <>
      <h1>History</h1>
      <ul className="history">
        {studies.map((study) => (
          <li key={study.id}>
            <button type="button" className="entry" onClick={() => openStudy(study)}>
              <span className="excerpt" lang="bn">
                {study.text}
              </span>
              <span className="quiet">
                {study.source.title ? `${study.source.title}, ` : ''}
                {formatDate(study.createdAt)}
              </span>
            </button>
            <button type="button" className="link" onClick={() => void deleteStudy(study.id)}>
              Delete
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}
