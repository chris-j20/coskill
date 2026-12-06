import assert from 'node:assert/strict';
import { mkdtemp, mkdir, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { documentFile, scanLibrary, searchSkills, splitDocument } from '../library.js';

test('reads YAML frontmatter and preserves malformed or ordinary Markdown', () => {
  const source = '\ufeff---\r\nname: field-review\r\ndescription: >\r\n  Review records\r\n  from the field.\r\n---\r\n\r\n# Review';
  assert.deepEqual(splitDocument(source), {
    metadata: { name: 'field-review', description: 'Review records from the field.\n' },
    body: '# Review',
  });
  for (const body of ['# Review\n---\nHorizontal rule', '---\nname: [\n---\n# Review']) {
    assert.deepEqual(splitDocument(body), { body, metadata: {} });
  }
});

test('combines roots and symlinks, searches body text, and confines related files', async t => {
  const temp = await realpath(await mkdtemp(path.join(tmpdir(), 'coskill-test-')));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const project = path.join(temp, 'skills');
  const personal = path.join(temp, 'personal');
  const skillDir = path.join(project, 'field-review');
  await mkdir(skillDir, { recursive: true });
  await mkdir(path.join(personal, 'another'), { recursive: true });
  await writeFile(path.join(skillDir, 'SKILL.md'), '---\nname: field-review\n---\n# Review\nUse a unique triangulation step.');
  await writeFile(path.join(personal, 'another', 'SKILL.md'), '---\nname: triangulation\n---\n# Another');
  await writeFile(path.join(project, 'runtime.md'), '# Shared reference');
  await writeFile(path.join(temp, 'outside.md'), '# Outside');
  await symlink(skillDir, path.join(personal, 'alias'));
  await symlink('../..', path.join(skillDir, 'cycle'));
  await symlink(path.join(temp, 'outside.md'), path.join(skillDir, 'escape.md'));

  const result = await scanLibrary([
    { directory: project, label: 'Project', group: 'workspace-fixture', kind: 'workspace' },
    { directory: personal, label: 'Personal', kind: 'personal' },
    { directory: path.join(temp, 'missing'), label: 'Missing', kind: 'custom' },
  ]);
  assert.equal(result.skills.length, 2);
  assert.equal(result.warnings.length, 1);
  assert.deepEqual(searchSkills(result.skills, 'triangulation').map(skill => skill.name), ['triangulation', 'field-review']);
  assert.equal(searchSkills(result.skills, 'unique', 'workspace-fixture').length, 1);
  const skill = result.skills.find(item => item.name === 'field-review');
  assert.equal(skill.locations.length, 2);
  assert.equal((await documentFile(skill, '../runtime.md')).file, path.join(project, 'runtime.md'));
  assert.equal(await documentFile(skill, 'escape.md'), null);
  assert.equal(await documentFile(skill, '../../outside.md'), null);
  assert.equal(await documentFile(skill, 'SKILL.md', 'asset'), null);
});

test('keeps distinct plugin releases and groups identical mirrors of one release', async t => {
  const temp = await mkdtemp(path.join(tmpdir(), 'coskill-cache-'));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const source = { label: 'example', kind: 'plugin' };
  const roots = await Promise.all(['one', 'mirror', 'older'].map(async (name, index) => {
    const directory = path.join(temp, name);
    const skillDir = path.join(directory, 'review');
    await mkdir(skillDir, { recursive: true });
    await writeFile(path.join(skillDir, 'SKILL.md'), '# Review');
    return { ...source, directory, version: index < 2 ? '1.2.0' : '1.0.0' };
  }));
  const result = await scanLibrary(roots);
  assert.deepEqual(result.skills.map(skill => skill.locations.length).sort(), [1, 2]);
  assert.equal(searchSkills(result.skills, 'review', result.sources[1].id).length, 1);
});
