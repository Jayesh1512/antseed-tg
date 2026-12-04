// The side-effect import. Use this from any process whose stdout is a wire:
//   import '@antseed/tg-reader/stdout-guard';
//
// It must come before anything that imports teleproto. ESM evaluates imports in order,
// which is the only reason this works.
//
// Kept separate from stdout-guard.js so that importing the pure helpers — in tests, or
// in another library — does not silently repurpose someone else's stdout.
import { installStdoutGuard } from './stdout-guard.js';

installStdoutGuard();