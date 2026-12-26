import { startRetention } from './retention.js';
import { checkApplicationCopies, googleWorkspaceStatus } from './googleWorkspace.js';
import { validateStartupConfig } from './config.js';
import { app } from './index.js';
import { startIntegrationWorker } from './integrationWorker.js';
import { deleteExpiredRegistrationDrafts } from './registrationDrafts.js';
import { cleanupStagedUploads, stagedStorageEnabled } from './stagedUploads.js';

const runtimeConfig = validateStartupConfig(process.env);
const stopIntegrationWorker = startIntegrationWorker(app.log);
const stopRetention = startRetention(app.log);
function cleanupDrafts() {
  deleteExpiredRegistrationDrafts().catch(() => app.log.warn('Registration draft cleanup failed'));
}
const draftCleanup = setInterval(cleanupDrafts, 60 * 60 * 1000);
draftCleanup.unref();
async function cleanupUploads() {
  if (!stagedStorageEnabled() && !process.env.PORTAL_BUCKET_NAME && !process.env.AWS_S3_BUCKET_NAME) return;
  try {
    const { failures } = await cleanupStagedUploads();
    if (failures) app.log.warn({ failures }, 'Staged file cleanup will retry');
  } catch {
    app.log.warn('Staged file cleanup failed');
  }
}
const uploadCleanup = setInterval(cleanupUploads, 5 * 60 * 1000);
uploadCleanup.unref();
// A read-only comparison on Drive. Repairs require the administrator's action.
const sheetAudit = setInterval(async () => {
  try {
    const status = await googleWorkspaceStatus();
    if (status.connected && status.health !== 'reconnect') await checkApplicationCopies();
  } catch { app.log.warn('Scheduled application sheet check failed'); }
}, 6 * 60 * 60 * 1000);
sheetAudit.unref();
app.addHook('onClose', async () => {
  clearInterval(sheetAudit);
  clearInterval(draftCleanup);
  clearInterval(uploadCleanup);
  stopRetention();
  stopIntegrationWorker();
});
app.addHook('onListen', async () => {
  cleanupDrafts();
  void cleanupUploads();
});
app.listen({ port: runtimeConfig.port, host: runtimeConfig.host }).catch((error) => {
  stopRetention();
  stopIntegrationWorker();
  app.log.error(error);
  process.exitCode = 1;
});
