#!/usr/bin/env node
import process from 'node:process';
import { consoleIo, runCli } from './cli';
import { fileURLToPath } from 'node:url';
import { delegateToService } from './cli-launcher';
import { failure } from './cli-output';

try {
  const args = process.argv.slice(2);
  process.exitCode = await delegateToService(args, fileURLToPath(import.meta.url)) ?? await runCli(args);
} catch (error) {
  consoleIo.error(failure(consoleIo.errorStyle, error));
  process.exitCode = 1;
}
