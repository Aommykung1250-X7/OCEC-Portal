import { getPool } from '../server/db.js';
import { checkCutover } from '../server/resultCutover.js';

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--round' && argv[i + 1]) args.round = argv[++i];
    else if (argv[i] === '--draft' && argv[i + 1]) args.draft = argv[++i];
  }
  return args;
}

async function main() {
  const { round, draft } = parseArgs(process.argv.slice(2));
  if (!round) {
    console.error('Usage: node scripts/check-result-cutover.js --round <examRoundId> [--draft <draftUuid>]');
    process.exitCode = 1;
    return;
  }
  try {
    const report = await checkCutover(getPool(), round, draft || null);
    console.log(JSON.stringify({ roundId: round, draftId: draft || null, ...report }, null, 2));
    if (report.blockers.length > 0) process.exitCode = 2;
  } finally {
    await getPool().end();
  }
}

main().catch((error) => {
  console.error(error?.message || error);
  process.exitCode = 1;
});
