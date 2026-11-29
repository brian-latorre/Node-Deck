import { useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'motion/react';
import {
  CheckCircle2,
  Database,
  FileText,
  Layers,
  Mic,
  MicOff,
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
import { TextInput } from '../../components/ui/TextInput';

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
  const [selectedIdeaId, setSelectedIdeaId] = useState<string | null>(
    ideas[0]?.id ?? null
  );
  const [listening, setListening] = useState(false);
  const [voiceNotice, setVoiceNotice] = useState<string | null>(null);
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
    () => projects.map((project) => normalizeTagSlug(project.name)).filter(Boolean),
    [projects]
  );

  const dynamicFilterTabs = useMemo(() => {
    const tags = buildDynamicIdeaFilterTags(
      ideas,
      projects.map((p) => p.name)
    );
    return [
      { id: 'all', label: 'Todas' },
      { id: 'inbox', label: 'inbox' },
      ...tags.map((tag) => ({ id: tag, label: `#${tag}` })),
    ];
  }, [ideas, projects]);

  const liveRoute = useMemo(() => {
    if (!inputText.trim()) return null;
    return routeIdeaLocally(inputText, discoveredSlugs);
  }, [inputText, discoveredSlugs]);

  const filteredIdeas = useMemo(() => {
    if (activeTag === 'all') return ideas;
    if (activeTag === 'inbox') return ideas.filter(isInboxIdea);
    return ideas.filter((note) => extractIdeaTags(note).includes(activeTag));
  }, [ideas, activeTag]);

  const inboxCount = useMemo(
    () => ideas.filter(isInboxIdea).length,
    [ideas]
  );

  const selectedIdea = useMemo(() => {
    const found = filteredIdeas.find((i) => i.id === selectedIdeaId);
    return found ?? filteredIdeas[0] ?? null;
  }, [filteredIdeas, selectedIdeaId]);

  const frontmatterPreview = useMemo(() => {
    if (liveRoute) {
      return buildIdeaFrontmatterPreview({
        targetFile: liveRoute.targetFile,
        createdAt: 'borrador local',
        source: inputSource,
        tags: liveRoute.tags,
        matchedRule: liveRoute.matchedRule,
        cleanText: liveRoute.cleanText,
      });
    }
    if (selectedIdea) {
      return buildIdeaFrontmatterPreview(selectedIdea);
    }
    return '';
  }, [liveRoute, selectedIdea, inputSource]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = inputText.trim();
    if (!trimmed || submitting) {
      if (!trimmed) {
        onNotify('warn', 'Escribe una idea antes de guardar.');
      }
      return;
    }

    setSubmitting(true);
    try {
      const created = await onAddIdea(trimmed, inputSource);
      setInputText('');
      setInputSource('text');
      setSelectedIdeaId(created.id);
      const createdTags = extractIdeaTags(created);
      if (
        activeTag !== 'all' &&
        !(activeTag === 'inbox' && isInboxIdea(created)) &&
        !createdTags.includes(activeTag)
      ) {
        setActiveTag(isInboxIdea(created) ? 'inbox' : (createdTags[0] ?? 'all'));
      }
    } catch {
      // Error toast is already surfaced by App.tsx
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
      const msg =
        'Dictado no disponible en este navegador. Usa escritura directa arriba.';
      setVoiceNotice(msg);
      onNotify('warn', msg);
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
          setVoiceNotice(null);
        }
      };

      recognition.onerror = (event) => {
        setListening(false);
        const msg =
          event.error === 'not-allowed' || event.error === 'service-not-allowed'
            ? 'Micrófono bloqueado en la vista previa. Permite el permiso o escribe la idea.'
            : 'No se pudo iniciar el dictado por voz. Intenta de nuevo o escribe arriba.';
        setVoiceNotice(msg);
        onNotify('warn', msg);
      };

      recognition.onend = () => {
        setListening(false);
      };

      recognitionRef.current = recognition;
      setVoiceNotice(null);
      setListening(true);
      recognition.start();
    } catch {
      setListening(false);
      const msg =
        'El dictado por voz fue bloqueado por el entorno actual. Escribe arriba.';
      setVoiceNotice(msg);
      onNotify('warn', msg);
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

  const tagCount = (filterId: string): number => {
    if (filterId === 'all') return ideas.length;
    if (filterId === 'inbox') return inboxCount;
    return ideas.filter((note) => extractIdeaTags(note).includes(filterId)).length;
  };

  return (
    <div className="space-y-4">
      {/* Capture Bar */}
      <section
        aria-label="Captura rápida de ideas"
        className="rounded-xl border border-[var(--nd-border)] bg-[var(--nd-surface)] p-4 space-y-2.5"
      >
        <form onSubmit={handleSubmit} className="flex items-center gap-2">
          <label htmlFor="idea-capture-input" className="sr-only">
            Escribir nueva idea
          </label>
          <TextInput
            ref={captureInputRef}
            id="idea-capture-input"
            size="lg"
            containerClassName="flex-1"
            className="text-sm"
            value={inputText}
            onChange={(e) => {
              setInputText(e.target.value);
              setInputSource('text');
            }}
            clearable
            onClear={() => setInputText('')}
            placeholder="Escribe una idea con múltiples #etiquetas (ej. #node-red #minecraft)... (Enter)"
          />

          <button
            type="button"
            onClick={handleToggleVoice}
            aria-label={
              listening ? 'Detener dictado por voz' : 'Iniciar dictado por voz'
            }
            aria-pressed={listening}
            title="Dictado por voz (es-PE)"
            className={`h-10 px-3 rounded-lg border text-xs font-semibold flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-[var(--nd-accent)] ${
              listening
                ? 'border-red-500/50 bg-red-500/12 text-[var(--nd-err)]'
                : 'border-[var(--nd-border-strong)] bg-[var(--nd-bg)] text-[var(--nd-fg-muted)] hover:text-[var(--nd-fg)]'
            }`}
          >
            {listening ? (
              <>
                <MicOff className="w-4 h-4" />
                <span className="flex items-center gap-0.5 h-3.5" aria-hidden="true">
                  {[0, 1, 2, 3].map((bar) => (
                    <motion.span
                      key={bar}
                      animate={{ scaleY: [0.35, 1, 0.45] }}
                      transition={{
                        repeat: Infinity,
                        duration: 0.65,
                        delay: bar * 0.12,
                      }}
                      className="w-0.5 h-3.5 bg-[var(--nd-err)] rounded-full origin-center"
                    />
                  ))}
                </span>
                <span>Escuchando</span>
              </>
            ) : (
              <>
                <Mic className="w-4 h-4" />
                <span>Voz</span>
              </>
            )}
          </button>

          <button
            type="submit"
            disabled={submitting}
            className="h-10 px-4 rounded-lg bg-[var(--nd-accent)] text-white text-xs font-semibold flex items-center gap-1.5 hover:brightness-110 disabled:opacity-50 transition cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-[var(--nd-accent)]"
          >
            <SendHorizontal className="w-3.5 h-3.5" />
            <span>Guardar</span>
          </button>
        </form>

        {/* Live deterministic multi-tag routing readout */}
        <div className="flex items-center justify-between gap-3 text-[11.5px] flex-wrap">
          <div className="font-mono text-[var(--nd-fg-muted)]">
            {liveRoute ? (
              <span>
                Etiquetas:{' '}
                <strong className="text-[var(--nd-accent)]">
                  {liveRoute.tags.map((t) => `#${t}`).join(' ')}
                </strong>{' '}
                · {liveRoute.matchedRule} · SQLite · 0 tokens
              </span>
            ) : (
              <span>
                Usa cualquier #etiqueta o nombre de proyecto · sin coincidencia va a inbox
              </span>
            )}
          </div>

          {voiceNotice && (
            <span className="text-[11px] text-[var(--nd-warn)]">
              {voiceNotice}
            </span>
          )}
        </div>
      </section>

      {/* Dynamic Multi-Tag Filter Bar + Batch AI Triage Button */}
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div
          role="tablist"
          aria-label="Filtros dinámicos por etiqueta"
          className="flex items-center gap-1 p-1 rounded-lg bg-[var(--nd-surface)] border border-[var(--nd-border)] overflow-x-auto max-w-full"
        >
          {dynamicFilterTabs.map((tab) => {
            const active = activeTag === tab.id;
            const count = tagCount(tab.id);
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setActiveTag(tab.id)}
                className={`h-7 px-2.5 rounded-md text-xs font-mono flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  active
                    ? 'bg-[var(--nd-accent-soft)] text-[var(--nd-fg)] font-semibold border border-[var(--nd-accent)]/40'
                    : 'text-[var(--nd-fg-muted)] hover:text-[var(--nd-fg)]'
                }`}
              >
                <span>{tab.label}</span>
                <span className="text-[10.5px] tabular-nums opacity-75">
                  {count}
                </span>
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={handleRunBatchTriage}
          disabled={inboxCount === 0 || triaging}
          title={
            inboxCount === 0
              ? 'No hay notas pendientes en inbox'
              : `Clasifica ${inboxCount} notas de inbox en una sola llamada por lote`
          }
          className="h-8 px-3 rounded-lg border border-[var(--nd-border-strong)] bg-[var(--nd-surface)] hover:bg-[var(--nd-surface-muted)] disabled:opacity-45 disabled:cursor-not-allowed text-xs font-semibold text-[var(--nd-fg)] flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
        >
          <Layers className="w-3.5 h-3.5 text-[var(--nd-accent)]" />
          <span>
            {inboxCount > 0
              ? `Clasificar inbox (${inboxCount} en lote)`
              : 'Inbox vacío (0)'}
          </span>
        </button>
      </div>

      {/* Main Split: Captured SQLite Multi-Tag List + Preview */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* Notes list */}
        <section
          aria-label="Notas registradas"
          className="lg:col-span-7 rounded-xl border border-[var(--nd-border)] bg-[var(--nd-surface)] overflow-hidden"
        >
          {filteredIdeas.length === 0 ? (
            <div className="p-8 text-center text-xs text-[var(--nd-fg-muted)]">
              Sin ideas en{' '}
              <span className="font-mono text-[var(--nd-fg)]">
                {activeTag === 'all'
                  ? 'ninguna etiqueta'
                  : activeTag === 'inbox'
                    ? 'inbox'
                    : `#${activeTag}`}
              </span>
              . Escribe arriba o pulsa el micrófono.
            </div>
          ) : (
            <div className="divide-y divide-[var(--nd-border)]">
              {filteredIdeas.map((note) => {
                const isSelected = selectedIdea?.id === note.id;
                const displayTags = extractIdeaTags(note);
                const inInbox = isInboxIdea(note);
                return (
                  <div
                    key={note.id}
                    className={`px-4 py-3 flex items-start justify-between gap-3 transition-colors ${
                      isSelected ? 'bg-[var(--nd-accent-soft)]/50' : ''
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setSelectedIdeaId(note.id)}
                      className="text-left min-w-0 flex-1 space-y-1.5 cursor-pointer focus-visible:outline-2 focus-visible:outline-[var(--nd-accent)] rounded"
                    >
                      <p className="text-xs font-medium text-[var(--nd-fg)] leading-snug">
                        {note.cleanText}
                      </p>

                      <div className="flex items-center gap-1.5 flex-wrap">
                        {inInbox ? (
                          <span className="px-1.5 py-0.5 rounded border border-amber-500/35 bg-amber-500/10 text-[10.5px] font-mono text-[var(--nd-warn)]">
                            #inbox
                          </span>
                        ) : (
                          displayTags.map((tag) => (
                            <span
                              key={`${note.id}-${tag}`}
                              className="px-1.5 py-0.5 rounded border border-[var(--nd-border-strong)] bg-[var(--nd-bg)] text-[10.5px] font-mono text-[var(--nd-accent)]"
                            >
                              #{tag}
                            </span>
                          ))
                        )}

                        <span className="text-[10.5px] font-mono text-[var(--nd-fg-muted)] flex items-center gap-1 ml-0.5">
                          {note.obsidianSynced ? (
                            <>
                              <CheckCircle2 className="w-3 h-3 text-[var(--nd-ok)]" />
                              <span>Obsidian</span>
                            </>
                          ) : (
                            <>
                              <Database className="w-3 h-3 text-[var(--nd-fg-subtle)]" />
                              <span>SQLite</span>
                            </>
                          )}
                        </span>
                      </div>

                      <div className="flex items-center gap-2 text-[11px] font-mono text-[var(--nd-fg-muted)] flex-wrap">
                        <span>{note.matchedRule}</span>
                        <span aria-hidden="true">·</span>
                        <span className="tabular-nums">{note.createdAt}</span>
                        {note.source === 'voice' && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>voz</span>
                          </>
                        )}
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => void onDeleteIdea(note.id)}
                      aria-label={`Eliminar idea: ${note.cleanText}`}
                      title="Eliminar nota"
                      className="w-7 h-7 rounded-md text-[var(--nd-fg-subtle)] hover:text-[var(--nd-err)] hover:bg-[var(--nd-surface-muted)] flex items-center justify-center shrink-0 transition-colors cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Markdown + Obsidian Mirror Preview */}
        <section
          aria-label="Vista previa Obsidian y SQLite"
          className="lg:col-span-5 rounded-xl border border-[var(--nd-border)] bg-[var(--nd-surface)] overflow-hidden"
        >
          <div className="px-4 py-3 border-b border-[var(--nd-border)] flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <FileText className="w-3.5 h-3.5 text-[var(--nd-accent)] shrink-0" />
              <h2 className="text-xs font-semibold text-[var(--nd-fg)] truncate">
                {liveRoute
                  ? `Borrador · ${liveRoute.tags.map((t) => `#${t}`).join(' ')}`
                  : selectedIdea
                    ? selectedIdea.obsidianSynced
                      ? 'Espejo Obsidian sincronizado'
                      : 'Registro SQLite local'
                    : 'Vista previa de nota'}
              </h2>
            </div>
            <span className="font-mono text-[10.5px] text-[var(--nd-fg-subtle)] shrink-0">
              SQLite · YAML
            </span>
          </div>

          <div className="p-4">
            {frontmatterPreview ? (
              <pre className="p-3.5 rounded-lg border border-[var(--nd-border)] bg-[var(--nd-bg)] font-mono text-[11.5px] leading-relaxed text-[var(--nd-fg-muted)] whitespace-pre-wrap break-words select-text">
                {frontmatterPreview}
              </pre>
            ) : (
              <p className="text-xs text-[var(--nd-fg-muted)]">
                Selecciona una nota o escribe arriba para ver las etiquetas y el bloque YAML.
              </p>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
