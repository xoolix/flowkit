const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const skills = path.resolve(__dirname, '..', 'skills');
const frontmatter = text => (text.match(/^---\n([\s\S]*?)\n---\n/) || [])[1];
const plainScalarBreaks = value =>
  !/^["'|>]/.test(value) && (/: |\s#/.test(value) || /^[-?:,[\]{}#&*!%@`]/.test(value));

test("every skill's frontmatter parses as YAML: a plain value holds no ': ', no ' #' and starts with no indicator", () => {
  const broken = [];
  for (const name of fs.readdirSync(skills)) {
    const file = path.join(skills, name, 'SKILL.md');
    if (!fs.existsSync(file)) continue;
    const block = frontmatter(fs.readFileSync(file, 'utf8'));
    assert.ok(block, `${name}: no frontmatter`);
    for (const line of block.split('\n')) {
      const field = line.match(/^\s*[\w-]+: (.+)$/);
      if (field && plainScalarBreaks(field[1].trim())) broken.push(`${name}: ${line.trim().slice(0, 80)}`);
    }
  }
  assert.deepEqual(broken, [], 'quote the value or reword it');
});
