// The part of a commit message that should not depend on anyone remembering to write it:
// the contract as it was recorded before the change, what was executed to verify it, and
// trailers a reader can check against the commit. The subject and the why stay with the
// author, in the repository's own language and style.
const path = require('path');
const {worktreeTree, internals} = require('./verify');
const {projectRoot, activeRun, readJson} = internals;

const indent = text =>
  text
    .trim()
    .split('\n')
    .map(line => '  ' + line)
    .join('\n');

function commitMessage(cwd, id) {
  const root = projectRoot(cwd);
  const active = activeRun(root, id);
  if (!active) throw Error('No active run');
  const {dir, run} = active;
  const verdict = readJson(path.join(dir, 'verdict.json'), null);
  if (!verdict?.ok || verdict.candidate !== worktreeTree(root))
    throw Error('Nothing to record: run `flowkit verify` first, and again after any change');
  const review = readJson(path.join(dir, 'review.json'), null);
  const config = run.config;
  const paragraphs = [];

  if (config.contractText)
    paragraphs.push('Contract (recorded before the change):\n' + indent(config.contractText));
  else if (config.contract) paragraphs.push(`Contract: ${config.contract}`);

  const regress = (config.regress || []).map(argv => argv.join(' '));
  paragraphs.push(
    [
      verdict.tdd
        ? `Verified by flowkit: ${config.tests.join(', ')} failed on the baseline and pass on this tree.`
        : 'Verified by flowkit: no new tests were declared, so nothing proved the behaviour was absent before.',
      regress.length ? `Regressions: ${regress.join('; ')}.` : null,
    ]
      .filter(Boolean)
      .join('\n'),
  );

  // A review of an earlier candidate says nothing about this tree.
  const reviewed = review && review.candidate === verdict.candidate ? review : null;
  if (reviewed)
    paragraphs.push(
      `${reviewed.fallbackFrom ? 'Fallback review' : 'Cross-review'} by ${reviewed.by} (${reviewed.mode}): ` +
        (reviewed.findings.length
          ? `${reviewed.findings.length} findings, addressed before this commit`
          : 'no findings') +
        (reviewed.fallbackFrom
          ? ` — ${reviewed.fallbackFrom.by} was unavailable, so this is not a cross-model review.`
          : '.'),
    );

  // Few and factual. Verified-Tree equals `git rev-parse HEAD^{tree}` when the whole
  // verified work is committed, which is what makes the claim checkable from a clone.
  const trailers = [`Flowkit-Run: ${run.id}`, `Verified-Tree: ${verdict.candidate}`];
  if (reviewed)
    trailers.push(
      // The model and effort that were asked for: a review on a CLI default is said to be one.
      `Reviewed-by-Model: ${reviewed.by}/${reviewed.model || 'default'} (${[
        reviewed.mode,
        reviewed.fallbackFrom && 'fallback',
        reviewed.effort && `effort ${reviewed.effort}`,
      ]
        .filter(Boolean)
        .join(', ')})`,
    );
  return paragraphs.join('\n\n') + '\n\n' + trailers.join('\n') + '\n';
}

module.exports = {commitMessage};
