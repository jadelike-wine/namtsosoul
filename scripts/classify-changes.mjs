import { appendFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

// Allow only documentation known not to feed the storefront or its build.
export function isDocsOnly(paths) {
  return paths.length > 0 && paths.every((path) =>
    /^(?:AGENTS|CONTRIBUTING|CUSTOMIZING|README(?:\.zh-CN)?)\.md$/.test(path)
    || path === '.github/pull_request_template.md'
    || /^docs\/.+\.md$/.test(path));
}

export function classify(env, diff = execFileSync) {
  const range = env.EVENT_NAME === 'push' ? [env.PUSH_BASE, env.PUSH_HEAD]
    : env.EVENT_NAME === 'pull_request' ? [env.PR_BASE, env.PR_HEAD] : [];
  if (range.length !== 2 || range.some((sha) => !/^[a-f0-9]{40}$/.test(sha ?? '') || /^0+$/.test(sha))) return false;
  try {
    // Disable rename detection so both the old and new names must be safe.
    const output = diff('git', ['diff', '--no-renames', '--name-only', '-z', ...range], { encoding: 'utf8' });
    return isDocsOnly(output.split('\0').filter(Boolean));
  } catch {
    // An unavailable or invalid comparison must never suppress verification.
    return false;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const docsOnly = classify(process.env);
  console.log(`docs_only=${docsOnly}`);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `docs_only=${docsOnly}\n`);
}
