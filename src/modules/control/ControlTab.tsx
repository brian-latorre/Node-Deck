import { useState } from 'react';
import type {
  ConnectionMode,
  LocalTelemetry,
  McpProfile,
  McpProfileId,
  McpServer,
  RegisterScriptPayload,
  ServiceItem,
  ServiceLogsResponse,
} from '../../types/nodedeck';
import { TelemetryRow } from './TelemetryRow';
import { ServiceDeckSection } from './ServiceDeckSection';
import { McpSwitcherSection } from './McpSwitcherSection';
import { RegisterScriptModal } from './RegisterScriptModal';

interface ControlTabProps {
  telemetry: LocalTelemetry;
  services: ServiceItem[];
  mcpServers: McpServer[];
  mcpProfiles: McpProfile[];
  activeAgentsCount: number;
  connectionMode: ConnectionMode;
  onControlService: (
    serviceId: string,
    action: 'start' | 'stop' | 'restart'
  ) => void;
  onFetchServiceLogs: (
    serviceId: string,
    lines?: number
  ) => Promise<ServiceLogsResponse>;
  onRegisterScript: (payload: RegisterScriptPayload) => Promise<void>;
  onToggleMcpServer: (serverId: string) => void;
  onApplyMcpProfile: (profileId: McpProfileId) => void;
  onRescanMcp: () => void;
  onCreateMcpProfile: (label: string, serverIds: string[]) => void;
  onDeleteMcpProfile: (profileId: string) => void;
  onSafeRestartClient: () => void;
  onToggleSimulatedLock: () => void;
  onOpenSettings: () => void;
}

export function ControlTab({
  telemetry,
  services,
  mcpServers,
  mcpProfiles,
  activeAgentsCount,
  connectionMode,
  onControlService,
  onFetchServiceLogs,
  onRegisterScript,
  onToggleMcpServer,
  onApplyMcpProfile,
  onRescanMcp,
  onCreateMcpProfile,
  onDeleteMcpProfile,
  onSafeRestartClient,
  onToggleSimulatedLock,
  onOpenSettings,
}: ControlTabProps) {
  const [modalOpen, setModalOpen] = useState(false);

  return (
    <div className="space-y-4">
      <TelemetryRow telemetry={telemetry} />

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        <div className="lg:col-span-7">
          <ServiceDeckSection
            services={services}
            onControlService={onControlService}
            onFetchServiceLogs={onFetchServiceLogs}
            onOpenRegisterModal={() => setModalOpen(true)}
          />
        </div>

        <div className="lg:col-span-5">
          <McpSwitcherSection
            servers={mcpServers}
            profiles={mcpProfiles}
            activeAgentsCount={activeAgentsCount}
            connectionMode={connectionMode}
            onToggleServer={onToggleMcpServer}
            onApplyProfile={onApplyMcpProfile}
            onRescanMcp={onRescanMcp}
            onCreateProfile={onCreateMcpProfile}
            onDeleteProfile={onDeleteMcpProfile}
            onSafeRestartClient={onSafeRestartClient}
            onToggleSimulatedLock={onToggleSimulatedLock}
            onOpenSettings={onOpenSettings}
          />
        </div>
      </div>

      <RegisterScriptModal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        onRegister={onRegisterScript}
      />
    </div>
  );
}
