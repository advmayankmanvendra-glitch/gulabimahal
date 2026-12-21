// npm run admin:create -- <username> "<Full name>"   (asks for the password, nothing is echoed)
import readline from 'node:readline';
import { loadConfig } from '../src/config.js';
import { openDatabase } from '../src/db.js';
import { createStaff } from '../src/auth.js';

const [username, name] = process.argv.slice(2);
if (!username) { console.error('Usage: npm run admin:create -- <username> "<Full name>"'); process.exit(1); }
const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
rl._writeToOutput = s => { if (!s.includes('Password')) return; rl.output.write(s); };
rl.question('Password (10+ characters): ', pw => {
  rl.close(); process.stdout.write('\n');
  try {
    const db = openDatabase(loadConfig().dbPath);
    createStaff(db, { username, name: name || username, role: 'admin', password: pw });
    console.log(`Administrator "${username}" created.`);
  } catch (err) { console.error(err.message); process.exit(1); }
});
