import type { RegisterScriptPayload } from '../types/nodedeck';

export interface ScriptValidationResult {
  valid: boolean;
  errors: Partial<Record<'name' | 'command' | 'cwd', string>>;
}

export function validateScriptDraft(
  draft: RegisterScriptPayload
): ScriptValidationResult {
  const errors: Partial<Record<'name' | 'command' | 'cwd', string>> = {};

  if (!draft.name.trim()) {
    errors.name = 'Ingresa un nombre para el script.';
  } else if (draft.name.trim().length < 3) {
    errors.name = 'Usa al menos 3 caracteres.';
  }

  if (!draft.command.trim()) {
    errors.command = 'Ingresa el comando a ejecutar.';
  }

  if (!draft.cwd.trim()) {
    errors.cwd = 'Indica el directorio de trabajo.';
  }

  return {
    valid: Object.keys(errors).length === 0,
    errors,
  };
}

export function slugifyScriptId(name: string): string {
  const base = name
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return base || 'custom-script';
}

export function buildManifestSnippet(draft: RegisterScriptPayload): string {
  const id = slugifyScriptId(draft.name.trim() || 'nuevo-servicio');
  const manifest = {
    schemaVersion: '1.0',
    services: [
      {
        id,
        name: draft.name.trim() || 'Nuevo servicio',
        command: draft.command.trim() || 'python main.py',
        cwd: draft.cwd.trim() || 'C:\\Dev\\Development',
        autoStart: draft.autoStart,
        restartPolicy: 'on-failure',
      },
    ],
  };

  return JSON.stringify(manifest, null, 2);
}
