import { useState } from 'react';
import { useApp } from './App';

export function WordsScreen() {
  const { words, platform, newWordsFor, addToAnki, downloadCards, setWordStatus, setTab } = useApp();
  const [filter, setFilter] = useState<'learning' | 'known'>('learning');
  const all = [...words.values()];
  const shown = all.filter((word) => word.status === filter);
  const ready = newWordsFor(null);

  if (all.length === 0) {
    return (
      <div className="empty">
        <h1>Words</h1>
        <p>Words from your passages collect here, grouped by their root form.</p>
        <button type="button" className="primary" onClick={() => setTab('study')}>
          Study a passage
        </button>
      </div>
    );
  }

  return (
    <>
      <h1>Words</h1>
      <div className="filter" role="group" aria-label="Show words">
        <button type="button" aria-pressed={filter === 'learning'} onClick={() => setFilter('learning')}>
          Learning ({all.length - all.filter((word) => word.status === 'known').length})
        </button>
        <button type="button" aria-pressed={filter === 'known'} onClick={() => setFilter('known')}>
          Known ({all.filter((word) => word.status === 'known').length})
        </button>
      </div>
      {filter === 'learning' && ready.length > 0 && (
        <div className="actions">
          {platform.canReachAnki && (
            <button type="button" className="primary" onClick={() => void addToAnki(ready)}>
              Add {ready.length} to Anki
            </button>
          )}
          <button type="button" onClick={() => void downloadCards(ready)}>
            Download for Anki
          </button>
        </div>
      )}
      {shown.length === 0 && <p className="quiet">No words here yet.</p>}
      <ul className="words">
        {shown.map((word) => (
          <li key={word.root}>
            <div>
              <strong lang="bn">{word.root}</strong>
              <span>{word.card.meaning}</span>
              {word.sources.length > 1 && <span className="seen">Seen in {word.sources.length} passages</span>}
            </div>
            <button
              type="button"
              className="link"
              onClick={() => void setWordStatus(word.root, filter === 'known' ? 'learning' : 'known')}
            >
              {filter === 'known' ? 'Keep learning' : 'I know this word'}
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}
