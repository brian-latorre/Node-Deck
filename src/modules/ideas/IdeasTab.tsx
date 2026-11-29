import { useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'motion/react';
import {
  FileText,
  Layers,
  Mic,
  MicOff,
  SendHorizontal,
  Trash2,
} from 'lucide-react';
import type { IdeaNote, IdeaTargetFile } from '../../types/nodedeck';
import {
  buildIdeaFrontmatterPreview,
  routeIdeaLocally,
} from '../../utils/ideaRouter';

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
  onAddIdea: (text: string, source: 'text' | 'voice') => Promise<IdeaNote>;
  onDeleteIdea: (ideaId: string) => Promise<void>;
  onBatchTriage: () => Promise<void>;
  onNotify: (tone: 'info' | 'success' | 'warn' | 'error', message: string) => void;
}

type DomainFilter = 'all' | IdeaTargetFile;

const DOMAIN_TABS: Array<{ id: DomainFilter; label: string }> = [
  { id: 'all', label: 'Todas' },
  { id: 'minecraft.md', label: 'minecraft.md' },
  { id: 'web.md', label: 'web.md' },
  { id: 'nodedeck.md', label: 'nodedeck.md' },
  { id: 'career.md', label: 'career.md' },
  { id: 'inbox.md', label: 'inbox.md' },
];

export function IdeasTab({
  ideas,
  onAddIdea,
  onDeleteIdea,
  onBatchTriage,
  onNotify,
}: IdeasTabProps) {
  const [inputText, setInputText] = useState('');
  const [activeDomain, setActiveDomain] = useState<DomainFilter>('all');
  const [selectedIdeaId, setSelectedIdeaId] = useState<string | null>(
    ideas[0]?.id ?? null
  );
  const [listening, setListening] = useState(false);
  const [voiceNotice, setVoiceNotice] = useState<string | null>(null);
  const [inputSource, setInputSource] = useState<'text' | 'voice'>('text');
  const [triaging, setTriaging] = useState(false);
  const recognitionRef = useRef<SpeechRecognitionInstanceLike | null>(null);

  useEffect(() => {
    return () => {
      try {
        recognitionRef.current?.stop();
      } catch {
        // Ignore cleanup errors
      }
    };
  }, []);

  const liveRoute = useMemo(() => {
    if (!inputText.trim()) return null;
    return routeIdeaLocally(inputText);
  }, [inputText]);

  const filteredIdeas = useMemo(() => {
    if (activeDomain === 'all') return ideas;
    return ideas.filter((note) => note.targetFile === activeDomain);
  }, [ideas, activeDomain]);

  const inboxCount = useMemo(
    () => ideas.filter((note) => note.targetFile === 'inbox.md').length,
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
    if (!trimmed) {
      onNotify('warn', 'Escribe una idea antes de guardar.');
      return;
    }

    const created = await onAddIdea(trimmed, inputSource);
    setInputText('');
    setInputSource('text');
    setSelectedIdeaId(created.id);
    if (activeDomain !== 'all' && activeDomain !== created.targetFile) {
      setActiveDomain(created.targetFile);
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

  const domainCount = (domain: DomainFilter): number => {
    if (domain === 'all') return ideas.length;
    return ideas.filter((i) => i.targetFile === domain).length;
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
          <input
            id="idea-capture-input"
            type="text"
            value={inputText}
            onChange={(e) => {
              setInputText(e.target.value);
              setInputSource('text');
            }}
            placeholder="Escribe una idea o usa #mc, #web, #study, #deck... (Enter)"
            className="flex-1 h-10 px-3.5 rounded-lg border border-[var(--nd-border-strong)] bg-[var(--nd-bg)] text-sm text-[var(--nd-fg)] placeholder:text-[var(--nd-fg-subtle)] focus-visible:outline-2 focus-visible:outline-[var(--nd-accent)]"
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
            className="h-10 px-4 rounded-lg bg-[var(--nd-accent)] text-white text-xs font-semibold flex items-center gap-1.5 hover:brightness-110 transition cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-[var(--nd-accent)]"
          >
            <SendHorizontal className="w-3.5 h-3.5" />
            <span>Guardar</span>
          </button>
        </form>

        {/* Live deterministic routing readout */}
        <div className="flex items-center justify-between gap-3 text-[11.5px] flex-wrap">
          <div className="font-mono text-[var(--nd-fg-muted)]">
            {liveRoute ? (
              <span>
                Destino:{' '}
                <strong className="text-[var(--nd-accent)]">
                  ideas/{liveRoute.targetFile}
                </strong>{' '}
                · {liveRoute.matchedRule} · 0 tokens
              </span>
            ) : (
              <span>
                Prefijos: #mc · #web · #study · #deck · sin prefijo va a inbox.md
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

      {/* Domain Filter Bar + Batch AI Triage Button */}
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div
          role="tablist"
          aria-label="Archivos de destino de ideas"
          className="flex items-center gap-1 p-1 rounded-lg bg-[var(--nd-surface)] border border-[var(--nd-border)] overflow-x-auto"
        >
          {DOMAIN_TABS.map((tab) => {
            const active = activeDomain === tab.id;
            const count = domainCount(tab.id);
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setActiveDomain(tab.id)}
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
              ? 'No hay notas pendientes en inbox.md'
              : `Clasifica ${inboxCount} notas de inbox.md en una sola llamada por lote`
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

      {/* Main Split: Captured List + YAML Frontmatter Preview */}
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
                {activeDomain === 'all' ? 'ningún archivo' : activeDomain}
              </span>
              . Escribe arriba o pulsa el micrófono.
            </div>
          ) : (
            <div className="divide-y divide-[var(--nd-border)]">
              {filteredIdeas.map((note) => {
                const isSelected = selectedIdea?.id === note.id;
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
                      className="text-left min-w-0 flex-1 space-y-1 cursor-pointer focus-visible:outline-2 focus-visible:outline-[var(--nd-accent)] rounded"
                    >
                      <p className="text-xs font-medium text-[var(--nd-fg)] leading-snug">
                        {note.cleanText}
                      </p>
                      <div className="flex items-center gap-2 text-[11px] font-mono text-[var(--nd-fg-muted)] flex-wrap">
                        <span className="text-[var(--nd-accent)]">
                          ideas/{note.targetFile}
                        </span>
                        {note.tags.length > 0 && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>
                              {note.tags.map((t) => `#${t}`).join(' ')}
                            </span>
                          </>
                        )}
                        <span aria-hidden="true">·</span>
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
                      onClick={() => onDeleteIdea(note.id)}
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

        {/* Markdown + YAML Frontmatter Preview */}
        <section
          aria-label="Vista previa Markdown"
          className="lg:col-span-5 rounded-xl border border-[var(--nd-border)] bg-[var(--nd-surface)] overflow-hidden"
        >
          <div className="px-4 py-3 border-b border-[var(--nd-border)] flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <FileText className="w-3.5 h-3.5 text-[var(--nd-accent)] shrink-0" />
              <h2 className="text-xs font-semibold text-[var(--nd-fg)] truncate">
                {liveRoute
                  ? `Borrador · ideas/${liveRoute.targetFile}`
                  : selectedIdea
                    ? `ideas/${selectedIdea.targetFile}`
                    : 'Vista previa Markdown'}
              </h2>
            </div>
            <span className="font-mono text-[10.5px] text-[var(--nd-fg-subtle)] shrink-0">
              YAML
            </span>
          </div>

          <div className="p-4">
            {frontmatterPreview ? (
              <pre className="p-3.5 rounded-lg border border-[var(--nd-border)] bg-[var(--nd-bg)] font-mono text-[11.5px] leading-relaxed text-[var(--nd-fg-muted)] whitespace-pre-wrap break-words select-text">
                {frontmatterPreview}
              </pre>
            ) : (
              <p className="text-xs text-[var(--nd-fg-muted)]">
                Selecciona una nota o escribe arriba para ver el bloque Markdown y YAML.
              </p>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
