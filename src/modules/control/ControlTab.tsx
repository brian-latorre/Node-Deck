import { useState } from 'react';
import type {
  ConnectionMode,
  DetectedServiceItem,
  LocalTelemetry,
  McpProfile,
  McpProfileId,
  McpServer,
  RegisterScriptPayload,
  ServiceItem,
  ServiceLogsResponse,
  StorageScanState,
} from '../../types/nodedeck';
import { TelemetryRow } from './TelemetryRow';
import { ServiceDeckSection } from './ServiceDeckSection';
import { McpSwitcherSection } from './McpSwitcherSection';
import { RegisterScriptModal } from './RegisterScriptModal';
import { StorageGuardCard } from '../storage/StorageGuardCard';

interface ControlTabProps {
  telemetry: LocalTelemetry;
  services: ServiceItem[];
  detectedServices: DetectedServiceItem[];
  mcpServers: McpServer[];
  mcpProfiles: McpProfile[];
  storage?: StorageScanState;
  storageCleaning: boolean;
  storageScanning: boolean;
  activeAgentsCount: number;
  connectionMode: ConnectionMode;
  onControlService: (
    serviceId: string,
    action: 'start' | 'stop' | 'restart'
  ) => void;
  onStopDetectedService: (pid: number) => void;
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
  onToggleLockOverride: () => void;
  onOpenSettings: () => void;
  onScanStorage: () => void;
  onQuickCleanStorage: () => void;
  onOpenStorageDrawer: () => void;
}

export function ControlTab({
  telemetry,
  services,
  detectedServices,
  mcpServers,
  mcpProfiles,
  storage,
  storageCleaning,
  storageScanning,
  activeAgentsCount,
  connectionMode,
  onControlService,
  onStopDetectedService,
  onFetchServiceLogs,
  onRegisterScript,
  onToggleMcpServer,
  onApplyMcpProfile,
  onRescanMcp,
  onCreateMcpProfile,
  onDeleteMcpProfile,
  onSafeRestartClient,
  onToggleLockOverride,
  onOpenSettings,
  onScanStorage,
  onQuickCleanStorage,
  onOpenStorageDrawer,
}: ControlTabProps) {
  const [modalOpen, setModalOpen] = useState(false);

  return (
    <div className="space-y-4">
      <TelemetryRow telemetry={telemetry} />

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        <div className="lg:col-span-7">
          <ServiceDeckSection
            services={services}
            detectedServices={detectedServices}
            onControlService={onControlService}
            onStopDetectedService={onStopDetectedService}
            onFetchServiceLogs={onFetchServiceLogs}
            onOpenRegisterModal={() => setModalOpen(true)}
          />
        </div>

        <div className="lg:col-span-5 space-y-4">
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
            onToggleLockOverride={onToggleLockOverride}
            onOpenSettings={onOpenSettings}
          />

          {storage && (
            <StorageGuardCard
              storage={storage}
              cleaning={storageCleaning}
              scanning={storageScanning}
              onScan={onScanStorage}
              onQuickCleanSafe={onQuickCleanStorage}
              onOpenDrawer={onOpenStorageDrawer}
            />
          )}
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
