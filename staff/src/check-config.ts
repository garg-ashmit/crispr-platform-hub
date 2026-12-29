// Says whether the settings are complete, without starting anything (deploy/up.sh and release.sh ask before they change something).
import { loadConfig } from './config.js';

try {
  loadConfig();
  console.log('settings ok');
} catch (err) {
  console.error((err as Error).message);
  process.exit(1);
}
