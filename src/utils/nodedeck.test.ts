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
import { filterProjects, formatTokenCompact } from './projectFilter';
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

test('routeIdeaLocally routes keywords deterministically and falls back to inbox.md', () => {
  const keywordWeb = routeIdeaLocally('Migrar hooks en React para el panel');
  assert.equal(keywordWeb.targetFile, 'web.md');

  const keywordCareer = routeIdeaLocally('Preparar entrevista de algoritmos');
  assert.equal(keywordCareer.targetFile, 'career.md');

  const fallback = routeIdeaLocally('Comprar adaptador USB para el escritorio');
  assert.equal(fallback.targetFile, 'inbox.md');
  assert.equal(fallback.matchedRule, 'Sin coincidencia (inbox)');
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

test('MockDataAdapter enforces safe client restart lock, batch triage, logs, and undo', async () => {
  const adapter = new MockDataAdapter();
  const locked = await adapter.safeRestartClient();
  assert.equal(locked.ok, false);

  await adapter.setSimulatedActiveAgents(0);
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

  const triaged = await adapter.batchTriageInbox();
  assert.equal(triaged.movedCount, 2);
  assert.equal(
    triaged.updatedIdeas.filter((n) => n.targetFile === 'inbox.md').length,
    0
  );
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
    hideCareerBar: true,
  });
  assert.equal(updatedSettings.hideCareerBar, true);
  const validation = await adapter.validateSettingsPaths(updatedSettings);
  assert.ok(validation.some((item) => item.key === 'mcpDirectory' && item.status === 'ok'));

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
