#!/usr/bin/env node
import { createSandboxServer } from '../tests/fixtures/sandbox-web/server.js';

const fixture = await createSandboxServer({ port: Number(process.env.PORT ?? 4173) });
process.stdout.write(`Sandbox web target listening at ${fixture.url}\n`);
const stop = async () => { await fixture.close(); process.exitCode = 0; };
process.once('SIGINT', stop);
process.once('SIGTERM', stop);
