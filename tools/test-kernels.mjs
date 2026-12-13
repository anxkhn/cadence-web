import { spawnSync } from 'node:child_process';

function hasIxBlaze() {
  if (process.env.NO_BLAZE === '1') return false;
  const probe = spawnSync('blaze', ['version'], { encoding: 'utf8' });
  if (probe.error || probe.status !== 0) return false;
  const out = `${probe.stdout ?? ''}${probe.stderr ?? ''}`;
  return /\bblaze\s+\d+\.\d+/i.test(out);
}

const useBlaze = hasIxBlaze();
const cmd = useBlaze ? 'blaze' : 'cargo';
const args = useBlaze ? ['test', 'kernels'] : ['test', '--manifest-path', 'kernels/Cargo.toml'];

const result = spawnSync(cmd, args, { stdio: 'inherit' });
if (result.error) {
  console.error(`Failed to run ${cmd}: ${result.error.message}`);
  process.exit(1);
}
process.exit(result.status ?? 1);
