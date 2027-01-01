#!/usr/bin/env node
import { run } from '../src/cli.js';

try {
  await run();
} catch (error) {
  console.error(`停止：${error.message}`);
  process.exitCode = 1;
}
