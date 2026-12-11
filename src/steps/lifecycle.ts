import { After } from '@cucumber/cucumber';
import { LydianWorld } from './world.js';

After(async function (this: LydianWorld) {
  await this.finalizeLifecycle();
});
