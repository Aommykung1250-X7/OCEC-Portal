import { validateStartupConfig } from './config.js';
import { app } from './index.js';
import { startIntegrationWorker } from './integrationWorker.js';
import { deleteExpiredRegistrationDrafts } from './registrationDrafts.js';

const runtimeConfig = validateStartupConfig(process.env);
const stopIntegrationWorker = startIntegrationWorker(app.log);
function cleanupDrafts() {
  deleteExpiredRegistrationDrafts().catch(() => app.log.warn('Registration draft cleanup failed'));
}
const draftCleanup = setInterval(cleanupDrafts, 60 * 60 * 1000);
draftCleanup.unref();
app.addHook('onClose', async () => {
  clearInterval(draftCleanup);
  stopIntegrationWorker();
});
app.addHook('onListen', async () => cleanupDrafts());
app.listen({ port: runtimeConfig.port, host: runtimeConfig.host }).catch((error) => {
  stopIntegrationWorker();
  app.log.error(error);
  process.exitCode = 1;
});
