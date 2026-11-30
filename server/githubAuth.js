const { spawn, execFile } = require('child_process');

let pending = null;

function authStatus() {
  return new Promise((resolve) => {
    execFile('gh', ['auth', 'status'], (err, stdout, stderr) => {
      const accounts = [];
      for (const line of `${stdout}\n${stderr}`.split('\n')) {
        const m = line.match(/Logged in to (\S+) account (\S+)/);
        if (m) accounts.push({ host: m[1], user: m[2] });
      }
      resolve({ accounts, pending: pending && { code: pending.code, url: pending.url, host: pending.host } });
    });
  });
}

function startLogin() {
  const host = 'github.com';
  if (pending) return Promise.resolve({ code: pending.code, url: pending.url, host: pending.host });

  return new Promise((resolve, reject) => {
    const proc = spawn('gh', ['auth', 'login', '--hostname', host, '--web', '--git-protocol', 'https', '--skip-ssh-key', '--scopes', 'workflow'], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const state = { proc, host, code: null, url: null };
    let output = '';

    const onData = (chunk) => {
      output += chunk;
      state.code = state.code || output.match(/one-time code: (\S+)/)?.[1];
      state.url = state.url || output.match(/(https:\/\/\S+\/login\/device)/)?.[1];
      if (state.code && state.url && pending !== state) {
        pending = state;
        resolve({ code: state.code, url: state.url, host });
      }
    };
    proc.stdout.on('data', onData);
    proc.stderr.on('data', onData);

    const timeout = setTimeout(() => proc.kill(), 15 * 60 * 1000);
    proc.on('error', (err) => reject(new Error(`Could not run gh: ${err.message}`)));
    proc.on('close', (code) => {
      clearTimeout(timeout);
      if (pending === state) pending = null;
      if (code === 0) execFile('gh', ['auth', 'setup-git', '--hostname', host], () => {});
      if (!state.code) reject(new Error(output.trim() || `gh auth login exited with code ${code}`));
    });
  });
}

module.exports = { authStatus, startLogin };
