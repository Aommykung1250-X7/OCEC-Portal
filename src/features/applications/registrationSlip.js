import { readFileAsDataUrl } from './formUtils.js';
import { optimizeRegistrationImage } from './registrationImage.js';
import { stageRegistrationFile } from '../../stagedFileSubmission.js';

export async function prepareRegistrationSlip(file, type, backendEnabled, onProgress) {
  if (backendEnabled) onProgress({ percent: 0 });
  const blob = backendEnabled ? await optimizeRegistrationImage(file, 'slip') : file;
  const slip = { name: file.name, type, dataUrl: await readFileAsDataUrl(blob) };
  if (backendEnabled) {
    await stageRegistrationFile(slip, { kind: 'slip', fileName: file.name, mimeType: type, blob }, onProgress);
  }
  return slip;
}
