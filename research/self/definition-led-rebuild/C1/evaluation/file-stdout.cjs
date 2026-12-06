const childProcess = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const spawnSync = childProcess.spawnSync;

childProcess.spawnSync = function captureNodeWithRegularFiles(command, args, options) {
  if (command !== process.execPath || options?.encoding !== 'utf8' || options.stdio !== undefined) {
    return spawnSync(command, args, options);
  }

  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'canon-cli-capture-'));
  const stdoutPath = path.join(directory, 'stdout');
  const stderrPath = path.join(directory, 'stderr');
  const stdoutFd = fs.openSync(stdoutPath, 'w');
  const stderrFd = fs.openSync(stderrPath, 'w');

  try {
    const result = spawnSync(command, args, {
      ...options,
      stdio: ['ignore', stdoutFd, stderrFd],
    });
    const stdout = fs.readFileSync(stdoutPath, 'utf8');
    const stderr = fs.readFileSync(stderrPath, 'utf8');
    return { ...result, output: [null, stdout, stderr], stdout, stderr };
  } finally {
    fs.closeSync(stdoutFd);
    fs.closeSync(stderrFd);
    fs.rmSync(directory, { recursive: true, force: true });
  }
};
