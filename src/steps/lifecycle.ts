import { After, Before } from '@cucumber/cucumber';
import { LydianWorld } from './world.js';
import { BlockedError } from '../core/errors.js';

Before(async function (this: LydianWorld) {
  try {
    await this.resetEnvironment();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    this.failures.push({ status: 'blocked', message: `reset failed: ${message}` });
    throw new BlockedError(`reset failed: ${message}`);
  }
});

After(async function (this: LydianWorld) {
  await this.finalizeLifecycle();
});
