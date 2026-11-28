import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const binDir = path.join(rootDir, 'node_modules', '.bin');

function hasBinary(name) {
  if (process.platform === 'win32') {
    return existsSync(path.join(binDir, `${name}.cmd`)) || existsSync(path.join(binDir, name));
  }

  return existsSync(path.join(binDir, name));
}

function runNpm(args, env = process.env) {
  const result = spawnSync('npm', args, {
    cwd: rootDir,
    stdio: 'inherit',
    shell: process.platform === 'win32',
    env,
  });

  if (result.error) {
    console.error(`[build] no se pudo ejecutar npm ${args.join(' ')}: ${result.error.message}`);
    process.exit(result.status ?? 1);
  }

  if (typeof result.status === 'number' && result.status !== 0) {
    process.exit(result.status);
  }

  if (result.signal) {
    console.error(`[build] npm ${args.join(' ')} terminó por la señal ${result.signal}`);
    process.exit(1);
  }
}

const requiredBinaries = ['tsc', 'vite'];
const missingBinaries = requiredBinaries.filter((name) => !hasBinary(name));

if (missingBinaries.length > 0) {
  console.log(`[build] devDependencies faltantes (${missingBinaries.join(', ')}): instalando...`);
  runNpm(['ci', '--include=dev', '--legacy-peer-deps']);
} else {
  console.log('[build] devDependencies presentes: omitiendo reinstalación.');
}

// Rolldown (Vite 8) inicializa un thread pool global que falla con
// "Resource temporarily unavailable" en hosts con pocos hilos (ej. Hostinger).
// Limitamos el pool con RAYON_NUM_THREADS=1 salvo que el entorno ya lo defina.
console.log('[build] compilando workspaces...');
runNpm(['run', 'build:workspaces'], {
  ...process.env,
  RAYON_NUM_THREADS: process.env.RAYON_NUM_THREADS ?? '1',
});
