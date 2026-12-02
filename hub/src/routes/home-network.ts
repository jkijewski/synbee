import type { FastifyInstance } from 'fastify';
import { validateHomeNetworks } from '../network.js';
import { HOME_NETWORKS_KEY, Settings } from '../settings.js';
import type { RouteContext } from './context.js';

// The home network (0005): the NAS's own subnets, found by the hub, and extra networks the owner adds, such as a
// second VLAN whose computers should reach SynBee too.
export function registerHomeNetworkRoutes(app: FastifyInstance, ctx: RouteContext): void {
  const settings = new Settings(ctx.db);
  const view = () => ({ detected: ctx.home.detected(), extra: settings.get<string[]>(HOME_NETWORKS_KEY, []) });

  app.get('/api/home-network', async () => view());
  app.put<{ Body: { extra?: unknown } }>('/api/home-network', async (req, reply) => {
    let extra: string[];
    try {
      extra = validateHomeNetworks(req.body?.extra);
    } catch (err) {
      return reply.code(400).send({ error: (err as Error).message });
    }
    // The owner's own computer must stay on the home network, or the next request would be refused.
    if (!ctx.home.includes(req.socket.remoteAddress, extra)) {
      return reply.code(400).send({ error: "Your computer's address wouldn't be on the home network any more; keep its network in the list" });
    }
    settings.set(HOME_NETWORKS_KEY, extra);
    ctx.home.refresh();
    console.log(`hub: extra home networks: ${extra.join(', ') || 'none'}`);
    return view();
  });
}
