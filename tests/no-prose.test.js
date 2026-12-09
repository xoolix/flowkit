const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const kit = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(kit, file), 'utf8');
const phrase = words => new RegExp(words.split(' ').join('\\s+'), 'i');

test('no-prose ships on demand, adapted from pstack', () => {
  const skill = JSON.parse(read('skills.json')).skills.find(s => s.name === 'no-prose');
  assert.ok(skill, 'declared in skills.json');
  assert.equal(skill.role, 'on-demand');
  assert.equal(skill.origin, 'cursor/plugins');
  assert.match(skill.version, /adapted/);
  assert.equal(skill.license, 'third-party/pstack.LICENSE');

  const text = read('skills/no-prose/SKILL.md');
  assert.match(text, /^name: no-prose$/m);
  assert.match(text, /pstack[\s\S]{0,200}`no-prose`[\s\S]{0,200}MIT/);
  assert.doesNotMatch(text, /poteto-mode|principle-encode-lessons|arena/, 'no reach into pstack-only skills');
  assert.match(read('README.md'), /`no-prose`/);
});

test('no-prose audits only tracked agent-facing prose, claim by claim, into three classes', () => {
  const text = read('skills/no-prose/SKILL.md');
  for (const file of ['AGENTS.md', 'CLAUDE.md', '.claude/rules', '.agents/skills']) assert.ok(text.includes(file), file);
  assert.match(text, /git ls-files/, "the kit's own installed skills are not the project's prose");
  assert.match(text, phrase('claim by claim'));
  for (const kind of ['Restates', 'Enforceable', 'Judgement']) assert.match(text, new RegExp(`\\*\\*${kind}`), kind);
  assert.match(text, /bytes before and after/i);
});

test('restatements go with their source cited, checks go to guardrail, guards stay until enforced', () => {
  const text = read('skills/no-prose/SKILL.md');
  assert.match(text, /cit(e|ing)[\s\S]{0,120}source/i, 'a deletion names what makes the claim redundant');
  assert.match(text, /`guardrail`/);
  assert.match(text, phrase('same commit as its check'));
  assert.match(text, /operational[\s\S]{0,80}security[\s\S]{0,200}until/i);
  assert.match(text, /`writing-for-agents`/);
  assert.match(text, /always-on/);
  assert.match(text, /ablation/, 'says what it leaves out of pstack');
  assert.match(text, /one commit[\s\S]{0,80}user's yes/);
});

test('its description parses as a plain YAML scalar', () => {
  const description = read('skills/no-prose/SKILL.md').match(/^description: (.*)$/m)[1];
  assert.ok(/^["'|>]/.test(description) || !/: |\s#/.test(description), 'a plain scalar cannot hold ": " or " #"');
});

test('the inventory takes every tracked SKILL.md, wherever the project keeps it', () => {
  assert.match(read('skills/no-prose/SKILL.md'), /git ls-files[^\n]*SKILL\.md/);
});
