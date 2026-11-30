import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Check,
  CheckCircle2,
  Code2,
  Copy,
  Database,
  Layers,
  Mic,
  MicOff,
  Plus,
  SendHorizontal,
  Trash2,
} from 'lucide-react';
import type { IdeaNote, ProjectEntry } from '../../types/nodedeck';
import {
  buildDynamicIdeaFilterTags,
  buildIdeaFrontmatterPreview,
  extractIdeaTags,
  isInboxIdea,
  normalizeTagSlug,
  routeIdeaLocally,
} from '../../utils/ideaRouter';
import { buildIdeasContextMarkdown } from '../../utils/ideasExport';

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  readonly isFinal: boolean;
  readonly 0: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  readonly results: ArrayLike<SpeechRecognitionResultLike>;
}

interface SpeechRecognitionErrorEventLike {
  readonly error: string;
}

interface SpeechRecognitionInstanceLike {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionInstanceLike;

interface SpeechWindow extends Window {
  SpeechRecognition?: SpeechRecognitionCtor;
  webkitSpeechRecognition?: SpeechRecognitionCtor;
}

interface IdeasTabProps {
  ideas: IdeaNote[];
  projects: ProjectEntry[];
  focusRequestId?: number;
  onAddIdea: (text: string, source: 'text' | 'voice') => Promise<IdeaNote>;
  onDeleteIdea: (ideaId: string) => Promise<void>;
  onBatchTriage: () => Promise<void>;
  onNotify: (tone: 'info' | 'success' | 'warn' | 'error', message: string) => void;
}

export function IdeasTab({
  ideas,
  projects,
  focusRequestId = 0,
  onAddIdea,
  onDeleteIdea,
  onBatchTriage,
  onNotify,
}: IdeasTabProps) {
  const [inputText, setInputText] = useState('');
  const [activeTag, setActiveTag] = useState<string>('all');
  const [showEmptyTags, setShowEmptyTags] = useState(false);
  const [expandedMetaId, setExpandedMetaId] = useState<string | null>(null);
  const [copiedContext, setCopiedContext] = useState(false);
  const [listening, setListening] = useState(false);
  const [inputSource, setInputSource] = useState<'text' | 'voice'>('text');
  const [triaging, setTriaging] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const recognitionRef = useRef<SpeechRecognitionInstanceLike | null>(null);
  const captureInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (focusRequestId > 0) {
      captureInputRef.current?.focus();
    }
  }, [focusRequestId]);

  useEffect(() => {
    return () => {
      try {
        recognitionRef.current?.stop();
      } catch {
        // Ignore cleanup errors
      }
    };
  }, []);

  const discoveredSlugs = useMemo(
    () =>
      projects
        .map((project) => normalizeTagSlug(project.name))
        .filter(Boolean),
    [projects]
  );

  const inboxCount = useMemo(() => ideas.filter(isInboxIdea).length, [ideas]);

  const tagCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const note of ideas) {
      for (const tag of extractIdeaTags(note)) {
        counts.set(tag, (counts.get(tag) ?? 0) + 1);
      }
    }
    return counts;
  }, [ideas]);

  const { visibleFilterTabs, hiddenEmptyTagsCount } = useMemo(() => {
    const allTags = buildDynamicIdeaFilterTags(
      ideas,
      projects.map((p) => p.name)
    );
    const nonZero = allTags.filter((tag) => (tagCounts.get(tag) ?? 0) > 0);
    const zero = allTags.filter((tag) => (tagCounts.get(tag) ?? 0) === 0);

    const chosenTags = showEmptyTags ? [...nonZero, ...zero] : nonZero;
    const tabs = [
      { id: 'all', label: 'Todas', count: ideas.length },
      { id: 'inbox', label: 'inbox', count: inboxCount },
      ...chosenTags.map((tag) => ({
        id: tag,
        label: `#${tag}`,
        count: tagCounts.get(tag) ?? 0,
      })),
    ];

    return {
      visibleFilterTabs: tabs,
      hiddenEmptyTagsCount: zero.length,
    };
  }, [ideas, projects, tagCounts, inboxCount, showEmptyTags]);

  const liveRoute = useMemo(() => {
    if (!inputText.trim()) return null;
    return routeIdeaLocally(inputText, discoveredSlugs);
  }, [inputText, discoveredSlugs]);

  const filteredIdeas = useMemo(() => {
    if (activeTag === 'all') return ideas;
    if (activeTag === 'inbox') return ideas.filter(isInboxIdea);
    return ideas.filter((note) => extractIdeaTags(note).includes(activeTag));
  }, [ideas, activeTag]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = inputText.trim();
    if (!trimmed || submitting) {
      if (!trimmed) {
        onNotify('warn', 'Escribe una idea primero.');
      }
      return;
    }

    setSubmitting(true);
    try {
      const created = await onAddIdea(trimmed, inputSource);
      setInputText('');
      setInputSource('text');
      const createdTags = extractIdeaTags(created);
      if (
        activeTag !== 'all' &&
        !(activeTag === 'inbox' && isInboxIdea(created)) &&
        !createdTags.includes(activeTag)
      ) {
        setActiveTag(isInboxIdea(created) ? 'inbox' : (createdTags[0] ?? 'all'));
      }
    } catch {
      // Surfacing handled by App.tsx
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggleVoice = () => {
    if (listening) {
      try {
        recognitionRef.current?.stop();
      } catch {
        // Ignore stop errors
      }
      setListening(false);
      return;
    }

    const speechWindow = window as SpeechWindow;
    const RecognitionCtor =
      speechWindow.SpeechRecognition ?? speechWindow.webkitSpeechRecognition;

    if (!RecognitionCtor) {
      onNotify('warn', 'Dictado no disponible en este navegador.');
      return;
    }

    try {
      const recognition = new RecognitionCtor();
      recognition.lang = 'es-PE';
      recognition.interimResults = true;
      recognition.continuous = false;

      recognition.onresult = (event) => {
        const chunks: string[] = [];
        for (let i = 0; i < event.results.length; i += 1) {
          chunks.push(event.results[i][0].transcript);
        }
        const transcript = chunks.join(' ').trim();
        if (transcript) {
          setInputText(transcript);
          setInputSource('voice');
        }
      };

      recognition.onerror = () => {
        setListening(false);
        onNotify('warn', 'Micrófono bloqueado o no disponible.');
      };

      recognition.onend = () => {
        setListening(false);
      };

      recognitionRef.current = recognition;
      setListening(true);
      recognition.start();
    } catch {
      setListening(false);
      onNotify('warn', 'No se pudo iniciar el micrófono.');
    }
  };

  const handleRunBatchTriage = async () => {
    if (inboxCount === 0 || triaging) return;
    setTriaging(true);
    try {
      await onBatchTriage();
    } finally {
      setTriaging(false);
    }
  };

  const handleCopyContext = async () => {
    const markdown = buildIdeasContextMarkdown(filteredIdeas, activeTag);
    let copied = false;

    if (
      navigator.clipboard &&
      typeof navigator.clipboard.writeText === 'function'
    ) {
      try {
        await navigator.clipboard.writeText(markdown);
        copied = true;
      } catch {
        copied = false;
      }
    }

    if (!copied) {
      try {
        const textarea = document.createElement('textarea');
        textarea.value = markdown;
        textarea.setAttribute('readonly', 'true');
        textarea.style.position = 'fixed';
        textarea.style.opacity = '0';
        textarea.style.pointerEvents = 'none';
        document.body.appendChild(textarea);
        textarea.select();
        copied = document.execCommand('copy');
        document.body.removeChild(textarea);
      } catch {
        copied = false;
      }
    }

    if (copied) {
      setCopiedContext(true);
      onNotify(
        'success',
        `Contexto copiado (${filteredIdeas.length} notas + CLI).`
      );
      setTimeout(() => setCopiedContext(false), 1800);
    } else {
      onNotify('warn', 'No se pudo copiar al portapapeles.');
    }
  };

  return (
    <div className="space-y-4">
      {/* Sleek Focus-Glow Capture Pill */}
      <section aria-label="Captura de ideas" className="nd-focus-glow">
        <form
          onSubmit={handleSubmit}
          className="relative z-10 flex items-center gap-2 p-1.5 pl-4 rounded-full border border-[var(--nd-border-strong)] bg-[var(--nd-surface)] shadow-sm focus-within:border-[var(--nd-accent)] transition-colors"
        >
          <label htmlFor="idea-capture-input" className="sr-only">
            Capturar idea
          </label>
          <input
            ref={captureInputRef}
            id="idea-capture-input"
            type="text"
            value={inputText}
            onChange={(e) => {
              setInputText(e.target.value);
              setInputSource('text');
            }}
            placeholder="Captura una idea (#etiqueta opcional)..."
            className="flex-1 bg-transparent text-sm text-[var(--nd-fg)] placeholder:text-[var(--nd-fg-subtle)] focus:outline-none min-w-0"
          />

          {liveRoute && (
            <span className="hidden sm:inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[var(--nd-accent-soft)] font-mono text-[11px] text-[var(--nd-accent)] shrink-0">
              {liveRoute.tags.map((t) => `#${t}`).join(' ')}
            </span>
          )}

          <button
            type="button"
            onClick={handleToggleVoice}
            aria-label={listening ? 'Detener voz' : 'Dictar por voz'}
            aria-pressed={listening}
            className={`h-8 px-3 rounded-full border text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer shrink-0 ${
              listening
                ? 'border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] text-[var(--status-danger)]'
                : 'border-[var(--nd-border)] bg-[var(--nd-bg)] text-[var(--nd-fg-muted)] hover:text-[var(--nd-fg)]'
            }`}
          >
            {listening ? (
              <>
                <MicOff className="w-3.5 h-3.5" />
                <span>Escuchando</span>
              </>
            ) : (
              <>
                <Mic className="w-3.5 h-3.5" />
                <span>Voz</span>
              </>
            )}
          </button>

          <button
            type="submit"
            disabled={submitting}
            className="h-8 px-4 rounded-full nd-cta-gradient text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50 transition cursor-pointer shrink-0"
          >
            <SendHorizontal className="w-3.5 h-3.5" />
            <span>Guardar</span>
          </button>
        </form>
      </section>

      {/* Dynamic Non-Zero Tag Pills + Context Export + Batch Triage */}
      <div className="flex items-center justify-between gap-2.5 flex-wrap">
        <div
          role="tablist"
          aria-label="Filtros por etiqueta"
          className="flex items-center gap-1.5 flex-wrap"
        >
          {visibleFilterTabs.map((tab) => {
            const active = activeTag === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setActiveTag(tab.id)}
                className={`relative h-7 px-3 rounded-full border text-xs font-mono flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                  active
                    ? 'border-transparent text-[var(--nd-cta-fg)] font-semibold'
                    : 'border-[var(--nd-border)] bg-[var(--nd-surface)] text-[var(--nd-fg-muted)] hover:text-[var(--nd-fg)]'
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="nodedeck-ideas-tag-active"
                    transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                    className="absolute inset-0 rounded-full nd-cta-gradient"
                  />
                )}
                <span className="relative z-10">{tab.label}</span>
                <span className="relative z-10 text-[10.5px] tabular-nums opacity-80">
                  {tab.count}
                </span>
              </button>
            );
          })}

          {hiddenEmptyTagsCount > 0 && (
            <button
              type="button"
              onClick={() => setShowEmptyTags((prev) => !prev)}
              className="h-7 px-2.5 rounded-full border border-dashed border-[var(--nd-border-strong)] text-[11px] font-medium text-[var(--nd-fg-muted)] hover:text-[var(--nd-fg)] flex items-center gap-1 cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-3 h-3" />
              <span>
                {showEmptyTags
                  ? 'Ocultar vacías'
                  : `Etiquetas (+${hiddenEmptyTagsCount})`}
              </span>
            </button>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => void handleCopyContext()}
            className="h-7 px-3 rounded-full border border-[var(--nd-border-strong)] bg-[var(--nd-surface)] hover:bg-[var(--nd-surface-muted)] text-xs font-medium text-[var(--nd-fg)] flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
          >
            {copiedContext ? (
              <>
                <Check className="w-3.5 h-3.5 text-[var(--nd-ok)]" />
                <span>Copiado</span>
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5 text-[var(--nd-accent)]" />
                <span>Copiar contexto</span>
              </>
            )}
          </button>

          {inboxCount > 0 && (
            <button
              type="button"
              onClick={() => void handleRunBatchTriage()}
              disabled={triaging}
              className="h-7 px-3 rounded-full border border-[var(--nd-border-strong)] bg-[var(--nd-surface)] hover:bg-[var(--nd-surface-muted)] disabled:opacity-45 text-xs font-medium text-[var(--nd-fg)] flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
            >
              <Layers className="w-3.5 h-3.5 text-[var(--nd-accent-rose)]" />
              <span>Clasificar ({inboxCount})</span>
            </button>
          )}
        </div>
      </div>

      {/* Clean Full-Width Notes Card List (with expandable per-note metadata) */}
      <section
        aria-label="Notas registradas"
        className="rounded-2xl border border-[var(--nd-border)] bg-[var(--nd-surface)] overflow-hidden"
      >
        {filteredIdeas.length === 0 ? (
          <div className="p-10 text-center text-xs text-[var(--nd-fg-muted)]">
            Sin notas en este filtro.
          </div>
        ) : (
          <div className="divide-y divide-[var(--nd-border)]">
            <AnimatePresence mode="popLayout" initial={false}>
              {filteredIdeas.map((note) => {
                const displayTags = extractIdeaTags(note);
                const inInbox = isInboxIdea(note);
                const metaOpen = expandedMetaId === note.id;

                return (
                  <motion.article
                    key={note.id}
                    layout
                    initial={{ opacity: 0, y: -4 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, scale: 0.98 }}
                    transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                    className="px-4 py-3 space-y-2"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0 flex-1 space-y-1.5">
                        <p className="text-xs font-medium text-[var(--nd-fg)] leading-relaxed">
                          {note.cleanText}
                        </p>

                        <div className="flex items-center gap-1.5 flex-wrap">
                          {inInbox ? (
                            <span className="px-2 py-0.5 rounded-full border border-[var(--status-warn-border)] bg-[var(--status-warn-bg)] text-[10.5px] font-mono text-[var(--status-warn)]">
                              #inbox
                            </span>
                          ) : (
                          displayTags.map((tag) => (
                            <span
                              key={`${note.id}-${tag}`}
                              className="px-2 py-0.5 rounded-full border border-[var(--nd-border-strong)] bg-[var(--nd-bg)] text-[10.5px] font-mono text-[var(--nd-accent)]"
                            >
                              #{tag}
                            </span>
                          ))
                        )}

                        <span className="text-[10.5px] font-mono text-[var(--nd-fg-subtle)] flex items-center gap-1 ml-1">
                          {note.obsidianSynced ? (
                            <>
                              <CheckCircle2 className="w-3 h-3 text-[var(--nd-ok)]" />
                              <span>Obsidian</span>
                            </>
                          ) : (
                            <>
                              <Database className="w-3 h-3" />
                              <span>SQLite</span>
                            </>
                          )}
                        </span>

                        <span className="text-[10.5px] font-mono tabular-nums text-[var(--nd-fg-subtle)]">
                          · {note.createdAt}
                        </span>
                        {note.source === 'voice' && (
                          <span className="text-[10.5px] font-mono text-[var(--nd-accent-rose)]">
                            · voz
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedMetaId(metaOpen ? null : note.id)
                        }
                        aria-expanded={metaOpen}
                        aria-label={`Ver metadata de ${note.cleanText}`}
                        title="Metadata YAML"
                        className={`w-7 h-7 rounded-full flex items-center justify-center transition-colors cursor-pointer ${
                          metaOpen
                            ? 'bg-[var(--nd-accent-soft)] text-[var(--nd-accent)]'
                            : 'text-[var(--nd-fg-subtle)] hover:text-[var(--nd-fg)] hover:bg-[var(--nd-surface-muted)]'
                        }`}
                      >
                        <Code2 className="w-3.5 h-3.5" />
                      </button>

                      <button
                        type="button"
                        onClick={() => void onDeleteIdea(note.id)}
                        aria-label={`Eliminar idea: ${note.cleanText}`}
                        className="w-7 h-7 rounded-full text-[var(--nd-fg-subtle)] hover:text-[var(--nd-err)] hover:bg-[var(--nd-surface-muted)] flex items-center justify-center transition-colors cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  <AnimatePresence initial={false}>
                    {metaOpen && (
                      <motion.div
                        initial={{ opacity: 0, height: 0 }}
                        animate={{ opacity: 1, height: 'auto' }}
                        exit={{ opacity: 0, height: 0 }}
                        transition={{
                          type: 'spring',
                          stiffness: 380,
                          damping: 32,
                        }}
                        className="overflow-hidden"
                      >
                        <pre className="mt-1 p-3 rounded-xl border border-[var(--nd-border)] bg-[var(--nd-bg)] font-mono text-[11px] leading-relaxed text-[var(--nd-fg-muted)] whitespace-pre-wrap break-words select-text">
                          {buildIdeaFrontmatterPreview(note)}
                        </pre>
                      </motion.div>
                    )}
                  </AnimatePresence>
                  </motion.article>
                );
              })}
            </AnimatePresence>
          </div>
        )}
      </section>
    </div>
  );
}
