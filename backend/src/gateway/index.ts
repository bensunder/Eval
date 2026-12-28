import type { Config } from '../config.js';
import type { Ledger } from './ledger.js';
import { LiveGateway } from './live.js';
import { SimulatedGateway } from './simulated.js';
import type { ModelGateway } from './types.js';

export const createGateway = (config: Config, ledger: Ledger): ModelGateway =>
  config.GATEWAY_URL ? new LiveGateway(config, ledger) : new SimulatedGateway(config);
