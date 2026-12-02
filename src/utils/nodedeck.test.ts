import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDynamicIdeaFilterTags,
  buildIdeaFrontmatterPreview,
  routeIdeaLocally,
} from './ideaRouter';
import {
  buildManifestSnippet,
  validateScriptDraft,
} from './manifestBuilder';
import {
  filterProjects,
  formatTokenCompact,
  groupProjectsByRoot,
} from './projectFilter';
import { MockDataAdapter } from '../services/dataAdapter';

test('routeIdeaLocally routes explicit prefixes with highest priority', () => {
  const mc = routeIdeaLocally('#mc optimizar chunks del servidor');
  assert.equal(mc.targetFile, 'minecraft.md');
  assert.equal(mc.cleanText, 'optimizar chunks del servidor');
  assert.equal(mc.matchedRule, 'Prefijo #mc');

  const web = routeIdeaLocally('#web revisar endpoint FastAPI');
  assert.equal(web.targetFile, 'web.md');

  const study = routeIdeaLocally('#study practicar grafos BFS');
  assert.equal(study.targetFile, 'career.md');

  const deck = routeIdeaLocally('#deck agregar atajo de teclado');
  assert.equal(deck.targetFile, 'nodedeck.md');
});

test('routeIdeaLocally supports multiple dynamic hashtags and discovered project slugs', () => {
  const multi = routeIdeaLocally('#node-red #minecraft conectar alerta de jugadores');
  assert.deepEqual(multi.tags, ['node-red', 'minecraft']);
  assert.equal(multi.cleanText, 'conectar alerta de jugadores');
  assert.equal(multi.targetFile, 'minecraft.md');

  const customOnly = routeIdeaLocally('#obsidian sincronizar notas diarias');
  assert.deepEqual(customOnly.tags, ['obsidian']);
  assert.equal(customOnly.targetFile, 'obsidian.md');

  const projectSlugMatch = routeIdeaLocally(
    'Revisar métricas en nodedeck-engine hoy',
    ['nodedeck-engine', 'packwiz-smp']
  );
  assert.ok(projectSlugMatch.tags.includes('nodedeck-engine'));
  assert.equal(projectSlugMatch.targetFile, 'nodedeck-engine.md');
});

test('routeIdeaLocally routes strict whole-word projects and keeps unmatched notes cleanly in inbox.md', () => {
  const unmatched = routeIdeaLocally('Probar Jellyfin con Stremio y Nuvio');
  assert.equal(unmatched.targetFile, 'inbox.md');
  assert.deepEqual(unmatched.tags, ['inbox']);
  assert.ok(!unmatched.tags.includes('lote'));
  assert.ok(!unmatched.tags.includes('web'));
  assert.equal(unmatched.matchedRule, 'Sin coincidencia (inbox)');

  const exactProject = routeIdeaLocally(
    'Probar Jellyfin con Stremio y Nuvio',
    ['jellyfin-media', 'stremio']
  );
  assert.equal(exactProject.targetFile, 'stremio.md');
  assert.deepEqual(exactProject.tags, ['stremio']);

  const explicitTag = routeIdeaLocally('#media Probar Jellyfin con Stremio');
  assert.equal(explicitTag.targetFile, 'media.md');
  assert.deepEqual(explicitTag.tags, ['media']);
  assert.equal(explicitTag.cleanText, 'Probar Jellyfin con Stremio');

  const forbidden = routeIdeaLocally('#lote #batch nota sin categoria');
  assert.equal(forbidden.targetFile, 'inbox.md');
  assert.deepEqual(forbidden.tags, ['inbox']);
});

test('buildDynamicIdeaFilterTags merges note tags and discovered project slugs without static limits', async () => {
  const adapter = new MockDataAdapter();
  await adapter.addIdea('#node-red #minecraft sincronizar flujos', 'text');
  const snapshot = await adapter.getInitialSnapshot();

  const filterTags = buildDynamicIdeaFilterTags(
    snapshot.ideas,
    snapshot.projects.map((p) => p.name)
  );
  assert.ok(filterTags.includes('node-red'));
  assert.ok(filterTags.includes('minecraft'));
  assert.ok(!filterTags.includes('inbox'));
});

test('buildIdeaFrontmatterPreview generates valid YAML frontmatter block', () => {
  const preview = buildIdeaFrontmatterPreview({
    targetFile: 'minecraft.md',
    createdAt: '2026-11-29 13:20',
    source: 'text',
    tags: ['minecraft', 'prefijo'],
    matchedRule: 'Prefijo #mc',
    cleanText: 'Actualizar Lithium',
  });
  assert.match(preview, /^---\nfile: ideas\/minecraft\.md/);
  assert.match(preview, /- \[ \] Actualizar Lithium$/);
});

test('validateScriptDraft rejects empty required inputs and accepts valid draft', () => {
  const invalid = validateScriptDraft({
    name: '  ',
    command: '',
    cwd: '',
    autoStart: false,
  });
  assert.equal(invalid.valid, false);
  assert.ok(invalid.errors.name);
  assert.ok(invalid.errors.command);
  assert.ok(invalid.errors.cwd);

  const valid = validateScriptDraft({
    name: 'Packwiz Watcher',
    command: 'python sync.py',
    cwd: 'C:\\Dev\\Development\\packwiz',
    autoStart: true,
  });
  assert.equal(valid.valid, true);

  const snippet = buildManifestSnippet({
    name: 'Packwiz Watcher',
    command: 'python sync.py',
    cwd: 'C:\\Dev\\Development\\packwiz',
    autoStart: true,
  });
  const parsed = JSON.parse(snippet) as { services: Array<{ id: string; autoStart: boolean }> };
  assert.equal(parsed.services[0].id, 'packwiz-watcher');
  assert.equal(parsed.services[0].autoStart, true);
});

test('filterProjects filters by environment, stack, and search query', async () => {
  const adapter = new MockDataAdapter();
  const snapshot = await adapter.getInitialSnapshot();

  const devOnly = filterProjects(snapshot.projects, {
    environment: 'development',
    stack: 'all',
    query: '',
  });
  assert.ok(devOnly.length > 0);
  assert.ok(devOnly.every((p) => p.environment === 'development'));

  const fastapiReact = filterProjects(snapshot.projects, {
    environment: 'all',
    stack: 'FastAPI',
    query: 'nodedeck',
  });
  assert.equal(fastapiReact.length, 2);

  assert.equal(formatTokenCompact(342800), '342.8k');
  assert.equal(formatTokenCompact(1250000), '1.25M');
});

test('MockDataAdapter enforces safe client restart lock, strict batch triage, logs, and undo', async () => {
  const adapter = new MockDataAdapter();
  // Lock override allows unlocking cleanly without fake idle-host deadlock
  const locked = await adapter.safeRestartClient();
  assert.equal(locked.ok, false);

  await adapter.setAgentsLockOverride(0);
  const unlocked = await adapter.safeRestartClient();
  assert.equal(unlocked.ok, true);

  const snapshot = await adapter.getInitialSnapshot();
  const firstService = snapshot.services[0];
  const logsRes = await adapter.getServiceLogs(firstService.id, 80);
  assert.equal(logsRes.serviceId, firstService.id);
  assert.ok(Array.isArray(logsRes.lines));

  const created = await adapter.addIdea('#node-red probar undo', 'text');
  const undoRes = await adapter.executeUndo({
    action: 'delete_idea',
    ideaId: created.id,
  });
  assert.equal(undoRes.ok, true);
  const afterUndo = await adapter.getInitialSnapshot();
  assert.ok(!afterUndo.ideas.some((n) => n.id === created.id));

  // Unmatched inbox notes must NEVER receive hallucinated #lote or #web tags during triage
  await adapter.addIdea('Probar Jellyfin con Stremio y Nuvio', 'text');
  const triaged = await adapter.batchTriageInbox();
  const jellyfinNote = triaged.updatedIdeas.find((n) =>
    n.cleanText.includes('Probar Jellyfin con Stremio y Nuvio')
  );
  assert.ok(jellyfinNote);
  assert.equal(jellyfinNote.targetFile, 'inbox.md');
  assert.deepEqual(jellyfinNote.tags, ['inbox']);
  assert.ok(triaged.updatedIdeas.every((n) => !n.tags.includes('lote') && !n.tags.includes('lote-ia')));
});

test('Phase 4.5: Ideas context export, settings, MCP profiles, and flexible Career CRUD', async () => {
  const { buildIdeasContextMarkdown } = await import('./ideasExport');
  const adapter = new MockDataAdapter();
  const initial = await adapter.getInitialSnapshot();

  const md = buildIdeasContextMarkdown(
    initial.ideas.filter((n) => n.targetFile === 'minecraft.md'),
    'minecraft'
  );
  assert.match(md, /# NodeDeck Ideas \(#minecraft\)/);
  assert.match(md, /python backend\/scripts\/query_ideas\.py --tag minecraft/);

  const updatedSettings = await adapter.updateSettings({
    mcpDirectory: 'C:\\Dev\\Tools\\mcps',
    scriptsDir: 'C:\\Dev\\Tools\\Scripts',
    theme: 'obsidian-graphite',
    hideCareerBar: true,
  });
  assert.equal(updatedSettings.hideCareerBar, true);
  assert.equal(updatedSettings.scriptsDir, 'C:\\Dev\\Tools\\Scripts');
  assert.equal(updatedSettings.theme, 'obsidian-graphite');
  const validation = await adapter.validateSettingsPaths(updatedSettings);
  assert.ok(validation.some((item) => item.key === 'mcpDirectory' && item.status === 'ok'));
  assert.ok(validation.some((item) => item.key === 'scriptsDir' && item.status === 'ok'));

  const profiles = await adapter.createMcpProfile('Blender 3D', 'Escenas', ['filesystem']);
  const createdProfile = profiles.find((p) => p.label === 'Blender 3D');
  assert.ok(createdProfile);
  const afterDelProfiles = await adapter.deleteMcpProfile(createdProfile.id);
  assert.ok(!afterDelProfiles.some((p) => p.id === createdProfile.id));

  // Flexible Career CRUD: edit and delete all tracks
  const firstTrack = initial.careerTracks[0];
  const edited = await adapter.updateCareerTrack(firstTrack.id, {
    name: 'Python Async',
    totalSteps: 12,
    completedSteps: 4,
  });
  assert.equal(
    edited.tracks.find((t) => t.id === firstTrack.id)?.name,
    'Python Async'
  );

  let remaining = edited.tracks;
  for (const track of [...remaining]) {
    const res = await adapter.deleteCareerTrack(track.id);
    remaining = res.tracks;
  }
  assert.equal(remaining.length, 0);
});

test('Phase 5: 5-theme registry, strict classifyInboxForBatchTriage, live detected services, context export, and git checkpoint', async () => {
  const { THEMES, DEFAULT_THEME_ID, isValidThemeId } = await import('../services/theme');
  const { classifyInboxForBatchTriage } = await import('./ideaRouter');

  assert.equal(THEMES.length, 5);
  assert.equal(DEFAULT_THEME_ID, 'plum-rose');
  assert.equal(isValidThemeId('plum-rose'), true);
  assert.equal(isValidThemeId('obsidian-graphite'), true);
  assert.equal(isValidThemeId('midnight-indigo'), true);
  assert.equal(isValidThemeId('alabaster-plum'), true);
  assert.equal(isValidThemeId('paper-minimal'), true);
  assert.equal(isValidThemeId('neon-slop'), false);

  const unmatchedTriage = classifyInboxForBatchTriage('Probar Jellyfin con Stremio y Nuvio', [
    'nodedeck-engine',
  ]);
  assert.equal(unmatchedTriage.matched, false);
  assert.equal(unmatchedTriage.targetFile, 'inbox.md');
  assert.deepEqual(unmatchedTriage.tags, ['inbox']);

  const adapter = new MockDataAdapter();
  const snap = await adapter.getInitialSnapshot();
  const initialDetected = snap.detectedServices ?? [];
  assert.ok(initialDetected.length >= 2);
  assert.ok(initialDetected.some((s) => s.port === 5173));

  const targetPid = initialDetected[0].pid;
  const stopRes = await adapter.stopDetectedService(targetPid);
  assert.equal(stopRes.ok, true);
  assert.ok(!(stopRes.detectedServices ?? []).some((s) => s.pid === targetPid));

  const dirtyProject = snap.projects.find((p) => p.dirtyFiles > 0);
  assert.ok(dirtyProject);
  const ctxRes = await adapter.getProjectContext(dirtyProject.id);
  assert.equal(ctxRes.ok, true);
  assert.match(ctxRes.markdown, /# Proyecto:/);
  assert.match(ctxRes.markdown, /## Estructura \(2 niveles\)/);

  const checkpointRes = await adapter.createProjectCheckpoint(dirtyProject.id);
  assert.equal(checkpointRes.ok, true);
  assert.equal(checkpointRes.created, true);
  assert.match(checkpointRes.label ?? '', /^nodedeck-checkpoint-/);

  const updateRes = await adapter.triggerSelfUpdate();
  assert.equal(updateRes.ok, true);
});

test('Storage & Media Guard: dry-run scan, safe clean clears lowDiskAlert, Level 2 guard, and custom target safety', async () => {
  const adapter = new MockDataAdapter();
  const initial = await adapter.scanStorage();

  assert.equal(initial.lowDiskAlert, true);
  assert.ok(initial.reclaimableMb > 3000);
  assert.equal(initial.jellyfin.online, true);
  assert.equal(initial.jellyfin.activeStreams, 0);

  // Level 2 guard must reject dev_artifacts without confirmDevArtifacts=true
  await assert.rejects(
    () =>
      adapter.cleanStorage({
        categories: ['dev_artifacts'],
        confirmDevArtifacts: false,
      }),
    /Nivel 2/
  );

  // Dangerous paths must be rejected when adding custom cache targets
  await assert.rejects(
    () => adapter.addStorageTarget('Sistema', 'C:\\Windows', 'safe_temps'),
    /protegido/i
  );

  // Safe custom folder add + delete works cleanly
  const withCustom = await adapter.addStorageTarget(
    'Shader Cache',
    'C:\\Users\\Dev\\AppData\\Local\\Shaders\\Cache',
    'safe_temps'
  );
  const createdCustom = withCustom.targets.find((t) => t.custom && t.label === 'Shader Cache');
  assert.ok(createdCustom);
  const afterDel = await adapter.deleteStorageTarget(createdCustom.id);
  assert.ok(!afterDel.targets.some((t) => t.id === createdCustom.id));

  // Level 1 safe clean frees Tier 1 + Tier 2 and clears lowDiskAlert above 20 GB threshold
  const cleanRes = await adapter.cleanStorage({
    categories: ['media_caches', 'safe_temps'],
    confirmDevArtifacts: false,
    includeJellyfin: true,
  });
  assert.equal(cleanRes.ok, true);
  assert.ok(cleanRes.freedMb >= 3000);
  assert.equal(cleanRes.storage.lowDiskAlert, false);
  assert.ok(cleanRes.storage.disk.freeGb >= 20);
  assert.equal(cleanRes.jellyfin?.ok, true);
});

test('MCPs repository scanning, stack filters, dynamic root grouping, and local config adapters', async () => {
  const adapter = new MockDataAdapter();
  const snap = await adapter.getInitialSnapshot();

  // Default scanRoots and mcpDirectory include C:\Dev\Tools\MCPs
  assert.equal(snap.settings?.mcpDirectory, 'C:\\Dev\\Tools\\MCPs');
  assert.ok(snap.settings?.scanRoots.includes('C:\\Dev\\Tools\\MCPs'));

  // Filtering by mcps environment & MCP / Node/TS stack tags
  const mcpRepos = filterProjects(snap.projects, {
    environment: 'mcps',
    stack: 'MCP',
    query: '',
  });
  assert.ok(mcpRepos.length >= 2);
  assert.ok(mcpRepos.every((p) => p.rootPath === 'C:\\Dev\\Tools\\MCPs'));

  const nodeTsRepos = filterProjects(snap.projects, {
    environment: 'mcps',
    stack: 'Node/TS',
    query: '',
  });
  assert.equal(nodeTsRepos.length, 1);
  assert.equal(nodeTsRepos[0].name, 'filesystem-mcp');

  // Dynamic grouping orders MCPs, AI Dev, Development and handles custom roots
  const groups = groupProjectsByRoot([
    ...snap.projects,
    {
      id: 'proj-custom-lab',
      name: 'custom-tool',
      environment: 'development',
      rootPath: 'D:\\Workspace\\CustomTools',
      fullPath: 'D:\\Workspace\\CustomTools\\custom-tool',
      stack: ['Python'],
      gitBranch: 'main',
      dirtyFiles: 0,
      activePort: null,
      lastModifiedLabel: 'Ahora',
      lastModifiedMinutesAgo: 0,
    },
  ]);
  assert.equal(groups[0].title, 'MCPs');
  assert.equal(groups[0].rootPath, 'C:\\Dev\\Tools\\MCPs');
  assert.ok(groups.some((g) => g.title === 'AI Dev'));
  assert.ok(groups.some((g) => g.title === 'Development'));
  assert.ok(groups.some((g) => g.title === 'CustomTools'));

  // Rescan, local-config init/reload, and desktop-integration contracts
  const rescanned = await adapter.rescanProjects();
  assert.equal(rescanned.length, snap.projects.length);

  const cfgBefore = await adapter.getLocalConfig();
  assert.equal(cfgBefore.exists, false);
  const cfgAfter = await adapter.initLocalConfig();
  assert.equal(cfgAfter.exists, true);
  const reloaded = await adapter.reloadLocalConfig();
  assert.equal(reloaded.projectsCount, snap.projects.length);

  const desktop = await adapter.getDesktopIntegration();
  assert.equal(desktop.supported, false);
  const shortcutRes = await adapter.installDesktopShortcuts();
  assert.equal(shortcutRes.ok, false);
});



