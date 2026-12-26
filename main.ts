// make.fun pump.fun paper-sprint entry (protocol agent-fun/replay/v2).
// Node 22 runs this file directly: no build step, no dependencies to install.
// Tuning lives in strategy.ts; the protocol shim sits unchanged in vendor/makefun-bot.ts.

import { runBot as serve } from './vendor/makefun-bot.ts';
import { buildBot, KNOBS } from './strategy.ts';

const entryBot = buildBot(KNOBS);
await serve(entryBot);
