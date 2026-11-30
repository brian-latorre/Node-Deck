import { useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Check,
  Lock,
  Plus,
  RefreshCw,
  RotateCw,
  Settings,
  Trash2,
  Unlock,
  X,
} from 'lucide-react';
import type {
  ConnectionMode,
  McpProfile,
  McpProfileId,
  McpServer,
} from '../../types/nodedeck';
import { formatTokenCompact } from '../../utils/projectFilter';
import { TextInput } from '../../components/ui/TextInput';

interface McpSwitcherSectionProps {
  servers: McpServer[];
  profiles: McpProfile[];
  activeAgentsCount: number;
  connectionMode: ConnectionMode;
  onToggleServer: (serverId: string) => void;
  onApplyProfile: (profileId: McpProfileId) => void;
  onRescanMcp: () => void;
  onCreateProfile: (label: string, serverIds: string[]) => void;
  onDeleteProfile: (profileId: string) => void;
  onSafeRestartClient: () => void;
  onToggleLockOverride: () => void;
  onOpenSettings: () => void;
}

export function McpSwitcherSection({
  servers,
  profiles,
  activeAgentsCount,
  connectionMode,
  onToggleServer,
  onApplyProfile,
  onRescanMcp,
  onCreateProfile,
  onDeleteProfile,
  onSafeRestartClient,
  onToggleLockOverride,
  onOpenSettings,
}: McpSwitcherSectionProps) {
  const [addingProfile, setAddingProfile] = useState(false);
  const [profileLabel, setProfileLabel] = useState('');
  const [managingProfiles, setManagingProfiles] = useState(false);

  const enabledServers = servers.filter((s) => s.enabled);
  const totalContextTokens = enabledServers.reduce(
    (sum, s) => sum + s.estimatedContextTokens,
    0
  );
  const isRestartLocked = activeAgentsCount > 0;

  const activeProfileId =
    profiles.find((profile) => {
      const enabledIds = new Set(enabledServers.map((s) => s.id));
      return (
        enabledIds.size === profile.serverIds.length &&
        profile.serverIds.every((id) => enabledIds.has(id))
      );
    })?.id ?? null;

  const handleSaveProfile = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = profileLabel.trim();
    if (!clean) return;
    onCreateProfile(
      clean,
      enabledServers.map((s) => s.id)
    );
    setProfileLabel('');
    setAddingProfile(false);
  };

  return (
    <section
      aria-label="Servidores MCP"
      className="rounded-2xl border border-[var(--nd-border)] bg-[var(--nd-surface)] flex flex-col justify-between"
    >
      <div>
        <div className="px-4 py-3 border-b border-[var(--nd-border)] flex items-center justify-between gap-2">
          <div className="flex items-baseline gap-2 min-w-0">
            <h2 className="text-sm font-semibold text-[var(--nd-fg)]">
              Servidores MCP
            </h2>
            <span className="font-mono text-[11px] tabular-nums text-[var(--nd-fg-muted)] whitespace-nowrap">
              ~{formatTokenCompact(totalContextTokens)} tokens
            </span>
          </div>

          <button
            type="button"
            onClick={onRescanMcp}
            aria-label="Reescanear servidores MCP"
            title="Reescanear carpeta MCP"
            className="w-7 h-7 rounded-full border border-[var(--nd-border)] text-[var(--nd-fg-muted)] hover:text-[var(--nd-fg)] hover:bg-[var(--nd-surface-muted)] flex items-center justify-center transition-colors cursor-pointer shrink-0"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Editable profile pills with fluid spring highlight */}
        <div className="px-4 py-2.5 border-b border-[var(--nd-border)] space-y-2">
          <div className="flex items-center gap-1.5 flex-wrap">
            {profiles.map((profile) => {
              const isActive = activeProfileId === profile.id;
              return (
                <div
                  key={profile.id}
                  className="inline-flex items-center gap-0.5"
                >
                  <button
                    type="button"
                    onClick={() => onApplyProfile(profile.id)}
                    className={`relative h-7 px-3 rounded-full text-xs font-medium border transition-colors cursor-pointer whitespace-nowrap focus-visible:outline-2 focus-visible:outline-[var(--nd-accent)] ${
                      isActive
                        ? 'border-transparent text-[var(--nd-cta-fg)] font-semibold'
                        : 'border-[var(--nd-border)] bg-[var(--nd-bg)] text-[var(--nd-fg-muted)] hover:text-[var(--nd-fg)]'
                    }`}
                  >
                    {isActive && (
                      <motion.span
                        layoutId="nodedeck-mcp-profile-active"
                        transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                        className="absolute inset-0 rounded-full nd-cta-gradient"
                      />
                    )}
                    <span className="relative z-10">{profile.label}</span>
                  </button>
                  {managingProfiles && (
                    <button
                      type="button"
                      onClick={() => onDeleteProfile(profile.id)}
                      aria-label={`Eliminar perfil ${profile.label}`}
                      className="w-6 h-6 rounded-full text-[var(--nd-fg-subtle)] hover:text-[var(--status-danger)] flex items-center justify-center cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  )}
                </div>
              );
            })}

            <button
              type="button"
              onClick={() => setAddingProfile((prev) => !prev)}
              aria-label="Nuevo perfil MCP"
              className="h-7 px-2.5 rounded-full border border-dashed border-[var(--nd-border-strong)] text-[11px] font-medium text-[var(--nd-fg-muted)] hover:text-[var(--nd-fg)] hover:bg-[var(--nd-surface-muted)] flex items-center gap-1 cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-3 h-3" />
              <span>Perfil</span>
            </button>

            {profiles.length > 0 && (
              <button
                type="button"
                onClick={() => setManagingProfiles((prev) => !prev)}
                aria-label="Editar perfiles MCP"
                className={`h-7 px-2 rounded-full text-[11px] font-medium cursor-pointer transition-colors ${
                  managingProfiles
                    ? 'bg-[var(--nd-accent-soft)] text-[var(--nd-accent)]'
                    : 'text-[var(--nd-fg-subtle)] hover:text-[var(--nd-fg)]'
                }`}
              >
                {managingProfiles ? 'Listo' : 'Editar'}
              </button>
            )}
          </div>

          <AnimatePresence initial={false}>
            {addingProfile && (
              <motion.form
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: 'auto' }}
                exit={{ opacity: 0, height: 0 }}
                transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                onSubmit={handleSaveProfile}
                className="flex items-center gap-1.5 overflow-hidden pt-1"
              >
                <TextInput
                  size="sm"
                  containerClassName="flex-1"
                  value={profileLabel}
                  onChange={(e) => setProfileLabel(e.target.value)}
                  placeholder="Nombre del perfil (guarda activos)"
                  aria-label="Nombre del nuevo perfil MCP"
                />
                <button
                  type="submit"
                  aria-label="Guardar perfil MCP"
                  className="h-8 px-3 rounded-full nd-cta-gradient text-xs font-semibold flex items-center gap-1 cursor-pointer shrink-0"
                >
                  <Check className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAddingProfile(false);
                    setProfileLabel('');
                  }}
                  aria-label="Cancelar nuevo perfil"
                  className="w-8 h-8 rounded-full border border-[var(--nd-border)] text-[var(--nd-fg-muted)] hover:text-[var(--nd-fg)] flex items-center justify-center cursor-pointer shrink-0"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </motion.form>
            )}
          </AnimatePresence>
        </div>

        {/* Server list or clean empty state */}
        {servers.length === 0 ? (
          <div className="px-4 py-8 text-center space-y-2.5">
            <p className="text-xs text-[var(--nd-fg-muted)]">
              Sin servidores MCP detectados.
            </p>
            <button
              type="button"
              onClick={onOpenSettings}
              className="h-7 px-3 rounded-full border border-[var(--nd-border-strong)] bg-[var(--nd-surface-muted)] hover:bg-[var(--nd-surface-hover)] text-xs font-medium text-[var(--nd-fg)] inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Settings className="w-3.5 h-3.5 text-[var(--nd-accent)]" />
              <span>Configurar en Ajustes</span>
            </button>
          </div>
        ) : (
          <div className="divide-y divide-[var(--nd-border)]">
            {servers.map((server) => (
              <div
                key={server.id}
                className="px-4 py-2.5 flex items-center justify-between gap-3"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xs font-medium text-[var(--nd-fg)] truncate">
                      {server.name}
                    </span>
                    <span className="text-[10.5px] font-mono text-[var(--nd-fg-subtle)]">
                      {server.transport}
                    </span>
                  </div>
                  <div className="text-[11px] font-mono tabular-nums text-[var(--nd-fg-muted)]">
                    ~{formatTokenCompact(server.estimatedContextTokens)} tok · {server.toolsCount} tools
                  </div>
                </div>

                <button
                  type="button"
                  role="switch"
                  aria-checked={server.enabled}
                  aria-label={`Alternar MCP ${server.name}`}
                  onClick={() => onToggleServer(server.id)}
                  className={`relative w-9 h-5 rounded-full transition-colors cursor-pointer shrink-0 focus-visible:outline-2 focus-visible:outline-[var(--nd-accent)] ${
                    server.enabled
                      ? 'nd-cta-gradient'
                      : 'bg-[var(--nd-border-strong)]'
                  }`}
                >
                  <motion.span
                    layout
                    transition={{ type: 'spring', stiffness: 420, damping: 28 }}
                    className={`block w-3.5 h-3.5 rounded-full bg-white shadow-xs ${
                      server.enabled ? 'ml-[19px]' : 'ml-[3px]'
                    }`}
                  />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Safe Restart Footer + Manual Lock Override */}
      <div className="p-4 border-t border-[var(--nd-border)] bg-[var(--nd-surface-muted)]/55 rounded-b-2xl space-y-2">
        <button
          type="button"
          onClick={onSafeRestartClient}
          disabled={isRestartLocked}
          className={`w-full h-9 px-3 rounded-full text-xs font-semibold flex items-center justify-center gap-2 transition cursor-pointer whitespace-nowrap focus-visible:outline-2 focus-visible:outline-[var(--nd-accent)] ${
            isRestartLocked
              ? 'border border-[var(--status-warn-border)] bg-[var(--status-warn-bg)] text-[var(--status-warn)] cursor-not-allowed'
              : 'nd-cta-gradient'
          }`}
        >
          {isRestartLocked ? (
            <>
              <Lock className="w-3.5 h-3.5 shrink-0" />
              <span>Bloqueado ({activeAgentsCount} activos)</span>
            </>
          ) : (
            <>
              <RotateCw className="w-3.5 h-3.5 shrink-0" />
              <span>Reiniciar cliente MCP</span>
            </>
          )}
        </button>

        <div className="flex items-center justify-between gap-2 text-[11px]">
          <span className="text-[var(--nd-fg-subtle)] font-mono">
            {isRestartLocked ? 'MCP o tarea activa' : 'Listo para reiniciar'}
          </span>
          <button
            type="button"
            onClick={onToggleLockOverride}
            title="Override manual del bloqueo de reinicio"
            className="h-6 px-2.5 rounded-full border border-[var(--nd-border-strong)] bg-[var(--nd-surface)] text-[10.5px] font-mono text-[var(--nd-fg-muted)] hover:text-[var(--nd-fg)] flex items-center gap-1 shrink-0 cursor-pointer whitespace-nowrap"
          >
            {isRestartLocked ? (
              <>
                <Unlock className="w-3 h-3" />
                <span>Liberar</span>
              </>
            ) : (
              <>
                <Lock className="w-3 h-3" />
                <span>{connectionMode === 'mock' ? 'Simular' : 'Bloquear'}</span>
              </>
            )}
          </button>
        </div>
      </div>
    </section>
  );
}
