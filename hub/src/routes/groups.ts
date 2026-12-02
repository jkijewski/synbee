import type { FastifyInstance, FastifyReply } from 'fastify';
import { GroupError } from '../groups.js';
import { CommandError } from '../ports.js';
import { groupChoices, groupWords, memberWords } from '../group-members.js';
import { idParam, type RouteContext } from './context.js';

// Light groups: create, plan, rename, members and commands, and what can be a member.
export function registerGroupRoutes(app: FastifyInstance, ctx: RouteContext): void {
  const { groups, control, devices, iconOf, labelsOf } = ctx;
  // What the group's members show: "Off", the one look they share, or how many are on (0008).
  const groupLight = (members: Array<{ ieee: string; endpoint?: number }>): string | null => {
    if (!control) return null;
    const known = control.knownDevices();
    return groupWords(
      members.map((m) => memberWords(known.find((x) => x.ieee_address.toLowerCase() === m.ieee), m.endpoint, control.deviceState(m.ieee) ?? {}, control.lightMode(m.ieee))),
    );
  };
  const groupReply = async <T>(reply: FastifyReply, fn: () => T | Promise<T>) => {
    try {
      return await fn();
    } catch (err) {
      if (err instanceof GroupError || err instanceof CommandError) return reply.code(err.status).send({ error: err.message });
      throw err;
    }
  };
  app.get('/api/groups', async () => groups.list().map((g) => ({ ...g, light: groupLight(g.members) })));
  // What can be put into a group: lights, switches and plugs, and each on/off channel of a multi-channel switch.
  app.get('/api/groups/choices', async () => {
    const known = control?.knownDevices() ?? [];
    return devices.list().flatMap((d) => {
      const labels = labelsOf(d.ieee);
      return groupChoices(known.find((x) => x.ieee_address.toLowerCase() === d.ieee)).map((c) => ({
        ...c,
        name: d.name,
        ...(c.channel ? { channelName: labels[c.channel] ?? c.channel } : {}),
        room: d.room,
        icon: iconOf(d.ieee).icon,
        status: d.status,
      }));
    });
  });
  app.post<{ Body: { name?: unknown; members?: unknown } }>('/api/groups', async (req, reply) => groupReply(reply, () => groups.create(req.body ?? {})));
  // Creates a planned group, such as one imported from Tuya, in Zigbee2MQTT once its devices have moved.
  app.post<{ Params: { id: string }; Body: { members?: unknown } }>('/api/groups/:id/create', async (req, reply) =>
    groupReply(reply, () => groups.create({ id: idParam(req.params.id), members: req.body?.members })),
  );
  // A new name; the group keeps its id, so whatever uses it keeps working.
  app.patch<{ Params: { id: string }; Body: { name?: unknown } }>('/api/groups/:id', async (req, reply) =>
    groupReply(reply, () => groups.rename(idParam(req.params.id), req.body?.name)),
  );
  app.put<{ Params: { id: string }; Body: { members?: unknown } }>('/api/groups/:id/members', async (req, reply) =>
    groupReply(reply, async () => {
      await groups.setMembers(idParam(req.params.id), req.body?.members);
      return { ok: true };
    }),
  );
  app.delete<{ Params: { id: string } }>('/api/groups/:id', async (req, reply) =>
    groupReply(reply, async () => {
      await groups.remove(idParam(req.params.id));
      return { ok: true };
    }),
  );
  app.post<{ Params: { id: string }; Body: unknown }>('/api/groups/:id/command', async (req, reply) => {
    const body = req.body;
    if (!body || typeof body !== 'object' || Array.isArray(body)) return reply.code(400).send({ error: 'Send an object of property values' });
    return groupReply(reply, async () => {
      await groups.command(idParam(req.params.id), body as Record<string, unknown>);
      return { ok: true };
    });
  });
}
