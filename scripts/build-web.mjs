// Bundles extension scripts and the web UI with esbuild.
import { build } from 'esbuild';
const common = { bundle: true, format: 'iife', target: 'chrome120', sourcemap: false, logLevel: 'info' };
await build({ ...common, entryPoints: ['src/ext/background.ts'], outfile: 'ext/background.js' });
await build({ ...common, entryPoints: ['src/ext/bridge.ts'], outfile: 'ext/bridge.js' });
await build({ ...common, entryPoints: ['src/ext/page.ts'], outfile: 'ext/page.js' });
await build({ ...common, entryPoints: ['src/ui/app.ts'], outfile: 'ui/app.js' });
