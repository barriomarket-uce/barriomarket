// npm ci that starts again when the network fails. npm repeats a request that gets no answer, but not a download that
// is cut in the middle, whatever fetch-retries says. Only for the codes below: a broken lock file, a package that does
// not exist or an install script that fails ends at the first attempt, and every error is always printed. What was
// downloaded stays in the cache of npm, so the next attempt only asks for the rest.
//
// Usage: node tools/npm/npm-ci.mjs [arguments of npm ci]
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const ATTEMPTS = 3;
const PAUSE_MS = 5_000;
const NETWORK_CODES = new Set([
  'EAI_AGAIN',
  'ECONNREFUSED',
  'ECONNRESET',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'EPIPE',
  'ERR_SOCKET_TIMEOUT',
  'ERR_STREAM_PREMATURE_CLOSE',
  'ETIMEDOUT',
]);

/** The code of the error that ended npm, if it is one of the network. */
export function networkCode(stderr) {
  const code = /^npm (?:error|ERR!) code (\S+)\s*$/m.exec(stderr)?.[1];
  return code && NETWORK_CODES.has(code) ? code : undefined;
}

function npmCi(args, cwd) {
  // npm is a .cmd on Windows, which needs a shell. The arguments are the ones of this repository
  const windows = process.platform === 'win32';
  const child = spawn(windows ? 'npm.cmd' : 'npm', ['ci', ...args], { cwd, shell: windows, stdio: ['ignore', 'inherit', 'pipe'] });
  let stderr = '';
  child.stderr.setEncoding('utf8').on('data', (text) => {
    stderr += text;
    process.stderr.write(text);
  });
  return new Promise((resolve, reject) => {
    child.on('error', reject);
    child.on('close', (code) => resolve({ code: code ?? 1, stderr }));
  });
}

/** The exit code of the last attempt. */
export async function install(args, { cwd, run = npmCi, pauseMs = PAUSE_MS } = {}) {
  for (let attempt = 1; ; attempt++) {
    const { code, stderr } = await run(args, cwd);
    const reason = code === 0 ? undefined : networkCode(stderr);
    if (!reason || attempt === ATTEMPTS) return code;
    process.stderr.write(`npm-ci: attempt ${attempt} of ${ATTEMPTS} failed with ${reason}, a network error. Trying again.\n`);
    await new Promise((resolve) => setTimeout(resolve, pauseMs));
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) process.exitCode = await install(process.argv.slice(2));
