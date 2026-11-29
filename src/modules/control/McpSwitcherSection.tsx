import { motion } from 'motion/react';
import { Lock, RotateCw, Unlock } from 'lucide-react';
import type {
  ConnectionMode,
  McpProfile,
  McpProfileId,
  McpServer,
} from '../../types/nodedeck';
import { formatTokenCompact } from '../../utils/projectFilter';

interface McpSwitcherSectionProps {
  servers: McpServer[];
  profiles: McpProfile[];
  activeAgentsCount: number;
  connectionMode: ConnectionMode;
  onToggleServer: (serverId: string) => void;
  onApplyProfile: (profileId: McpProfileId) => void;
  onSafeRestartClient: () => void;
  onToggleSimulatedLock: () => void;
}

export function McpSwitcherSection({
  servers,
  profiles,
  activeAgentsCount,
  connectionMode,
  onToggleServer,
  onApplyProfile,
  onSafeRestartClient,
  onToggleSimulatedLock,
}: McpSwitcherSectionProps) {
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

  return (
    <section
      aria-label="Servidores MCP"
      className="rounded-xl border border-[var(--nd-border)] bg-[var(--nd-surface)] flex flex-col justify-between"
    >
      <div>
        <div className="px-4 py-3 border-b border-[var(--nd-border)] flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-[var(--nd-fg)]">
            Servidores MCP
          </h2>
          <span className="font-mono text-xs tabular-nums text-[var(--nd-fg-muted)] whitespace-nowrap">
            ~{formatTokenCompact(totalContextTokens)} tokens
          </span>
        </div>

        {/* Profile preset buttons */}
        <div className="px-4 py-2.5 border-b border-[var(--nd-border)] flex items-center gap-1.5">
          {profiles.map((profile) => {
            const isActive = activeProfileId === profile.id;
            return (
              <button
                key={profile.id}
                type="button"
                onClick={() => onApplyProfile(profile.id)}
                className={`flex-1 h-7 px-2 rounded-md text-xs font-medium border transition-colors cursor-pointer whitespace-nowrap focus-visible:outline-2 focus-visible:outline-[var(--nd-accent)] ${
                  isActive
                    ? 'border-[var(--nd-accent)] bg-[var(--nd-accent-soft)] text-[var(--nd-fg)] font-semibold'
                    : 'border-[var(--nd-border)] bg-[var(--nd-bg)] text-[var(--nd-fg-muted)] hover:text-[var(--nd-fg)]'
                }`}
              >
                {profile.label}
              </button>
            );
          })}
        </div>

        {/* Server list */}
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
                  ~{formatTokenCompact(server.estimatedContextTokens)} tokens · {server.toolsCount} tools
                </div>
              </div>

              <button
                type="button"
                role="switch"
                aria-checked={server.enabled}
                aria-label={`Activar o desactivar servidor MCP ${server.name}`}
                onClick={() => onToggleServer(server.id)}
                className={`relative w-9 h-5 rounded-full transition-colors cursor-pointer shrink-0 focus-visible:outline-2 focus-visible:outline-[var(--nd-accent)] ${
                  server.enabled
                    ? 'bg-[var(--nd-accent)]'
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
      </div>

      {/* Safe Restart Footer */}
      <div className="p-4 border-t border-[var(--nd-border)] bg-[var(--nd-surface-muted)]/60 rounded-b-xl space-y-2.5">
        <button
          type="button"
          onClick={onSafeRestartClient}
          disabled={isRestartLocked}
          className={`w-full h-9 px-3 rounded-lg text-xs font-semibold flex items-center justify-center gap-2 transition cursor-pointer whitespace-nowrap focus-visible:outline-2 focus-visible:outline-[var(--nd-accent)] ${
            isRestartLocked
              ? 'border border-amber-500/40 bg-amber-500/10 text-[var(--nd-warn)] cursor-not-allowed'
              : 'bg-[var(--nd-accent)] text-white hover:brightness-110'
          }`}
        >
          {isRestartLocked ? (
            <>
              <Lock className="w-3.5 h-3.5 shrink-0" />
              <span>
                Reinicio bloqueado ({activeAgentsCount}{' '}
                {activeAgentsCount === 1 ? 'agente activo' : 'agentes activos'})
              </span>
            </>
          ) : (
            <>
              <RotateCw className="w-3.5 h-3.5 shrink-0" />
              <span>Reiniciar cliente MCP</span>
            </>
          )}
        </button>

        <div className="flex items-center justify-between gap-2 text-[11px]">
          <span className="text-[var(--nd-fg-muted)] leading-snug">
            {isRestartLocked
              ? `Bloqueado: ${activeAgentsCount} ${
                  activeAgentsCount === 1 ? 'agente activo' : 'agentes activos'
                }. Detén la sesión para reiniciar.`
              : 'Sin agentes activos. Aplica los cambios reiniciando el cliente.'}
          </span>

          {connectionMode === 'mock' && (
            <button
              type="button"
              onClick={onToggleSimulatedLock}
              title="Alterna un agente simulado en Mock Mode para probar el bloqueo"
              className="h-6 px-2 rounded border border-[var(--nd-border-strong)] bg-[var(--nd-surface)] text-[10.5px] font-mono text-[var(--nd-fg-muted)] hover:text-[var(--nd-fg)] flex items-center gap-1 shrink-0 cursor-pointer whitespace-nowrap"
            >
              {isRestartLocked ? (
                <>
                  <Unlock className="w-3 h-3" />
                  <span>Liberar</span>
                </>
              ) : (
                <>
                  <Lock className="w-3 h-3" />
                  <span>Simular agente</span>
                </>
              )}
            </button>
          )}
        </div>
      </div>
    </section>
  );
}
