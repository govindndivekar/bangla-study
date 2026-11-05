import { useMemo, useState } from 'react';
import { resolveModels } from '../core/openrouter';
import { normalizeBangla } from '../core/text';
import type { Card, Question, Study } from '../core/types';
import { useApp } from './App';
import { SignIn } from './SignIn';

export function StudyScreen() {
  const { view, apiKey, study, setView, cancel, setTab, platform, onlineUser } = useApp();

  if (view.kind === 'done') return <StudyResultView study={view.study} />;

  if (view.kind === 'working') {
    return (
      <>
        <section className="passage">
          <p lang="bn">{view.text}</p>
        </section>
        <p className="working" role="status">
          Reading with {view.modelName}. Free models can take up to two minutes.
          {view.request > 1 && ` Attempt ${view.request} of 3.`}
        </p>
        <button type="button" onClick={cancel}>
          Cancel
        </button>
      </>
    );
  }

  if (view.kind === 'failed') {
    const { text, source, problem } = view;
    return (
      <>
        <section className="passage">
          <p lang="bn">{text}</p>
        </section>
        <p className="problem" role="alert">
          {problem.message}
        </p>
        {problem.details && (
          <details className="failure-details">
            <summary>Show what happened</summary>
            <ul>
              {problem.details.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
            <button type="button" onClick={() => void navigator.clipboard.writeText(problem.details!.join('\n'))}>
              Copy details
            </button>
          </details>
        )}
        {problem.fix === 'sign_in' ? (
          <SignIn />
        ) : (
          <div className="actions">
            {problem.fix === 'settings' && (
              <button type="button" onClick={() => setTab('settings')}>
                Open Settings
              </button>
            )}
            <button type="button" className="primary" onClick={() => study(text, source)}>
              Try again
            </button>
          </div>
        )}
        <button type="button" className="link" onClick={() => setView({ kind: 'idle', draft: '' })}>
          Start over
        </button>
      </>
    );
  }

  return (
    <>
      <h1 className="welcome" lang="bn">
        আজ কী পড়বেন?
      </h1>
      {!apiKey && <SignIn />}
      {apiKey && (
        <form
          className="compose"
          onSubmit={(event) => {
            event.preventDefault();
            study(view.draft);
          }}
        >
          <label htmlFor="passage">Paste a Bengali passage</label>
          <textarea
            id="passage"
            lang="bn"
            rows={7}
            value={view.draft}
            onChange={(event) => setView({ kind: 'idle', draft: event.target.value })}
          />
          <button type="submit" className="primary" disabled={!view.draft.trim()}>
            Study this passage
          </button>
          <p className="quiet">{platform.passageHint}</p>
        </form>
      )}
      {!onlineUser && (
        <p className="online-nudge">
          Your work is only on this device.{' '}
          <button type="button" className="link" onClick={() => setTab('settings')}>
            Save it online
          </button>
        </p>
      )}
    </>
  );
}

const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Marks each card's word in the passage, and taps jump to its card. */
function Passage({ study }: { study: Study }) {
  const parts = useMemo(() => {
    const text = study.text.normalize('NFC');
    const forms = [...new Set(study.result.cards.map((card) => card.word_in_text.normalize('NFC')))]
      .sort((a, b) => b.length - a.length)
      .map(escapeRegex);
    return text.split(new RegExp(`(${forms.join('|')})`, 'g'));
  }, [study]);

  const jump = (word: string) => {
    document.getElementById(`card-${normalizeBangla(word)}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  const cardWords = new Set(study.result.cards.map((card) => card.word_in_text.normalize('NFC')));

  return (
    <section className="passage" aria-labelledby="read-heading">
      <h2 id="read-heading">Read in Bangla</h2>
      <p lang="bn">
        {parts.map((part, index) =>
          cardWords.has(part) ? (
            <button key={index} type="button" className="marked" onClick={() => jump(part)}>
              {part}
            </button>
          ) : (
            part
          ),
        )}
      </p>
      {study.source.url && (
        <a href={study.source.url} target="_blank" rel="noreferrer">
          {study.source.title || 'Open the source page'}
        </a>
      )}
    </section>
  );
}

function CardRow({ card }: { card: Card }) {
  const { words, setWordStatus } = useApp();
  const word = words.get(normalizeBangla(card.root_word));
  const timesSeen = word?.sources.length ?? 1;

  return (
    <li id={`card-${normalizeBangla(card.word_in_text)}`} className="card">
      <div className="card-front">
        <strong lang="bn">{card.word_in_text}</strong>
        <span>{card.banglish}</span>
        {timesSeen > 1 && <span className="seen">Seen in {timesSeen} passages</span>}
      </div>
      <div className="card-back">
        <p className="meaning">{card.meaning}</p>
        <p lang="bn">{card.example_bangla}</p>
        <p className="quiet">{card.example_banglish}</p>
        <p className="quiet">{card.example_english}</p>
      </div>
      {word && (
        <button type="button" className="link" onClick={() => void setWordStatus(word.root, 'known')}>
          I know this word
        </button>
      )}
    </li>
  );
}

function Cards({ study }: { study: Study }) {
  const { words, platform, newWordsFor, addToAnki, downloadCards, setWordStatus } = useApp();
  const [showKnown, setShowKnown] = useState(false);
  const isKnown = (card: Card) => words.get(normalizeBangla(card.root_word))?.status === 'known';
  const learning = study.result.cards.filter((card) => !isKnown(card));
  const known = study.result.cards.filter(isKnown);
  const ready = newWordsFor(study);

  return (
    <section aria-labelledby="cards-heading">
      <h2 id="cards-heading">Anki cards</h2>
      <ul className="cards">
        {learning.map((card) => (
          <CardRow key={card.root_word} card={card} />
        ))}
      </ul>
      {learning.length === 0 && <p className="quiet">You know every word in this passage.</p>}
      {known.length > 0 && (
        <button type="button" className="link" onClick={() => setShowKnown(!showKnown)}>
          {showKnown ? 'Hide' : 'Show'} {known.length} {known.length === 1 ? 'word' : 'words'} you know
        </button>
      )}
      {showKnown && (
        <ul className="known">
          {known.map((card) => (
            <li key={card.root_word}>
              <span lang="bn">{card.word_in_text}</span> {card.meaning}{' '}
              <button
                type="button"
                className="link"
                onClick={() => void setWordStatus(normalizeBangla(card.root_word), 'learning')}
              >
                Keep learning
              </button>
            </li>
          ))}
        </ul>
      )}
      {ready.length > 0 ? (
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
      ) : (
        learning.length > 0 && <p className="quiet">These cards are already exported.</p>
      )}
    </section>
  );
}

function QuestionItem({ item }: { item: Question }) {
  const [open, setOpen] = useState(false);
  return (
    <li>
      <p lang="bn">{item.question}</p>
      {open ? (
        <p className="answer" lang="bn">
          {item.answer}
        </p>
      ) : (
        <button type="button" className="link" onClick={() => setOpen(true)}>
          Show answer
        </button>
      )}
    </li>
  );
}

function ModelSwitch({ study }: { study: Study }) {
  const { models, modelOrder, studyWith } = useApp();
  const options = resolveModels(models, modelOrder).filter((model) => model.id !== study.model);
  const [choice, setChoice] = useState('');
  const chosen = options.find((model) => model.id === choice) ?? options[0];

  return (
    <footer className="made-by">
      <p className="quiet">Answered by {study.servedBy}</p>
      {options.length > 0 && (
        <div className="switch">
          <label htmlFor="rerun-model">Compare with another model</label>
          <select id="rerun-model" value={chosen.id} onChange={(event) => setChoice(event.target.value)}>
            {options.map((model) => (
              <option key={model.id} value={model.id}>
                {model.name}
              </option>
            ))}
          </select>
          <button type="button" onClick={() => studyWith(study, chosen)}>
            Run with this model
          </button>
        </div>
      )}
    </footer>
  );
}

function StudyResultView({ study }: { study: Study }) {
  const { setView } = useApp();
  const { result } = study;
  return (
    <article className="result">
      <button type="button" className="link new" onClick={() => setView({ kind: 'idle', draft: '' })}>
        New passage
      </button>
      <Passage study={study} />
      <section aria-labelledby="simple-heading">
        <h2 id="simple-heading" lang="bn">
          সহজ বাংলায় অর্থ
        </h2>
        <p lang="bn">{result.simple_bangla}</p>
      </section>
      <section aria-labelledby="banglish-heading">
        <h2 id="banglish-heading">Banglish</h2>
        <p>{result.banglish}</p>
      </section>
      <section aria-labelledby="english-heading">
        <h2 id="english-heading">English meaning</h2>
        <p>{result.english}</p>
      </section>
      <Cards study={study} />
      <section aria-labelledby="test-heading">
        <h2 id="test-heading">Knowledge test</h2>
        <ol className="questions">
          {result.questions.map((item) => (
            <QuestionItem key={item.question} item={item} />
          ))}
        </ol>
      </section>
      <ModelSwitch study={study} />
    </article>
  );
}
