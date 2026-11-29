import type { Settings } from '../shared/settings';
import type { EngineController } from './engine';

/** Runs on every service-worker boot (not only on install): load settings and (re)start the engine. */
export async function bootstrap(deps: {
  controller: Pick<EngineController, 'apply'>;
  loadSettings: () => Promise<Settings>;
}): Promise<void> {
  await deps.controller.apply(await deps.loadSettings());
}
