#!/usr/bin/env node
/**
 * Runs one of this repository's shell scripts with a real bash, on any platform.
 *
 * The verification gate and the operational scripts are bash (the D1 integration
 * suite, the MCP dry-run gate, provisioning). That is fine on Linux and macOS,
 * where `bash` is simply on PATH, and on Windows only by accident: Git for
 * Windows ships bash at `…\Git\bin\bash.exe` and puts only `…\Git\cmd` on PATH,
 * so a plain `bash script.sh` in an npm script fails with "command not found"
 * even though a perfectly good bash is installed.
 *
 * This resolves bash explicitly instead of assuming PATH, so the same npm script
 * line works everywhere. It deliberately does NOT translate the scripts
 * themselves: they run under Git Bash's MSYS runtime, where `/dev/null`,
 * `mktemp`, `sed`, `curl` and POSIX paths all exist, so no other change is
 * needed.
 *
 * Usage: node scripts/run-bash.mjs <script> [args...]
 */
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

/** Where Git for Windows installs bash, in the order worth trying. */
function windowsBashCandidates() {
  const programFiles = [process.env.ProgramFiles, process.env['ProgramFiles(x86)']].filter(Boolean);
  return [
    ...programFiles.flatMap((base) => [
      join(base, 'Git', 'bin', 'bash.exe'),
      join(base, 'Git', 'usr', 'bin', 'bash.exe'),
    ]),
    process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, 'Programs', 'Git', 'bin', 'bash.exe'),
    // WSL's bash is a different filesystem view and cannot run these scripts
    // against a Windows working tree, so it is intentionally not a candidate.
  ].filter(Boolean);
}

/**
 * The bash to run. On Windows a PATH hit is trusted first (a shell started from
 * Git Bash or a PATH that already includes it), then the installer locations.
 * Elsewhere the name alone is enough.
 */
function resolveBash() {
  if (process.platform !== 'win32') return 'bash';
  const onPath = spawnSync('bash', ['--version'], { stdio: 'ignore' });
  if (onPath.status === 0) return 'bash';
  const found = windowsBashCandidates().find((candidate) => existsSync(candidate));
  if (found) return found;

  console.error(
    [
      'No bash found, so this script cannot run.',
      'It is a bash script, and Windows does not ship one: install Git for Windows',
      '(https://git-scm.com/download/win) and run the command again.',
      'Linux and macOS already have bash on PATH and need nothing extra.',
    ].join('\n'),
  );
  process.exit(1);
}

const [script, ...args] = process.argv.slice(2);
if (!script) {
  console.error('usage: node scripts/run-bash.mjs <script> [args...]');
  process.exit(2);
}

const result = spawnSync(resolveBash(), [script, ...args], { stdio: 'inherit' });
if (result.error) {
  console.error(`Failed to run ${script} with bash: ${result.error.message}`);
  process.exit(1);
}
// A signalled child has no exit code; report it the way a shell would.
process.exit(result.status ?? 128 + (result.signal ? 1 : 0));
