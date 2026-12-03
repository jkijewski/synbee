import { useCallback, useEffect, useState } from 'react';
import { api, ApiError, type DeviceRow, type GroupChoiceRow, type LightGroup } from './api';
import { byRoom } from './byRoom';
import { useApi } from './useApi';
import { Icon } from './Icons';
import { GroupLightState } from './LightState';
import { confirmDelete, ItemLink, useHashId } from './Related';
import { ItemRooms, RoomSections, useRooms } from './RoomSections';
import { featureFor, featureUI } from './features';
import { withLightOn } from '../../src/features/index.js';

// Light groups: one Zigbee command for several bulbs, such as "Living room lights", or for the channels of a switch.

/** A member as the hub takes it: a whole device, or a switch channel with its endpoint. */
type Pick = { ieee: string; endpoint?: number };
const pickOf = (m: { ieee: string; endpoint?: number; channel?: string }): Pick => (m.channel !== undefined && m.endpoint !== undefined ? { ieee: m.ieee, endpoint: m.endpoint } : { ieee: m.ieee });
const choicePick = (c: GroupChoiceRow): Pick => (c.endpoint !== undefined ? { ieee: c.ieee, endpoint: c.endpoint } : { ieee: c.ieee });
const keyOf = (p: Pick) => (p.endpoint !== undefined ? `${p.ieee}/${p.endpoint}` : p.ieee);
/** Whether a group member is this choice: the same device, and for a channel the same endpoint. */
const isChoice = (m: { ieee: string; endpoint?: number }, c: GroupChoiceRow) => m.ieee === c.ieee && (c.endpoint === undefined || m.endpoint === c.endpoint);
/** "biurko komputerowe · LED" for a channel, the device's name otherwise. */
const choiceLabel = (c: { name: string; channelName?: string }) => (c.channelName ? `${c.name} · ${c.channelName}` : c.name);

export function Groups() {
  const [groups, setGroups] = useState<LightGroup[] | null>(null);
  const [devices, setDevices] = useState<DeviceRow[]>([]);
  // The group being made or edited: its name and members in one place. `was` is what an existing group had, to send
  // only what changed (a new name keeps the group's id, so its actions and rules keep working).
  const [editing, setEditing] = useState<{ id?: number; name: string; members: Pick[]; create: boolean; was?: { name: string; members: Pick[] } } | null>(null);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  const { rooms, membership } = useRooms(groups);
  // What can be in a group: lights, switches and plugs, and each on/off channel of a multi-channel switch.
  const choices = useApi<GroupChoiceRow[]>('/api/groups/choices');
  const lights = choices.data ?? [];
  const [focus] = useHashId();
  useEffect(() => {
    // After a frame, so a folded room holding the group has unfolded.
    if (focus && groups) requestAnimationFrame(() => document.getElementById(`group-${focus}`)?.scrollIntoView({ block: 'center' }));
  }, [focus, groups]);

  const load = useCallback(() => {
    api<LightGroup[]>('GET', '/api/groups').then(setGroups, (e: ApiError) => setMessage({ text: e.message, error: true }));
    api<DeviceRow[]>('GET', '/api/devices').then(setDevices, () => undefined);
  }, []);
  useEffect(load, [load]);
  // The groups' light states follow the lights.
  useEffect(() => {
    const t = setInterval(() => {
      if (document.visibilityState === 'visible') api<LightGroup[]>('GET', '/api/groups').then(setGroups, () => undefined);
    }, 8000);
    return () => clearInterval(t);
  }, []);

  const call = async (fn: () => Promise<unknown>, ok?: string) => {
    setMessage(null);
    try {
      await fn();
      if (ok) setMessage({ text: ok, error: false });
      load();
      return true;
    } catch (err) {
      setMessage({ text: (err as ApiError).message, error: true });
      return false;
    }
  };

  const save = async () => {
    if (!editing) return;
    const { id, members, was } = editing;
    const name = editing.name.trim();
    const sameMembers = (a: Pick[], b: Pick[]) => a.map(keyOf).sort().join() === b.map(keyOf).sort().join();
    const done = await call(async () => {
      if (id === undefined) return api('POST', '/api/groups', { name, members });
      if (was && name !== was.name) await api('PATCH', `/api/groups/${id}`, { name });
      if (editing.create) return api('POST', `/api/groups/${id}/create`, { members });
      if (!was || !sameMembers(members, was.members)) await api('PUT', `/api/groups/${id}/members`, { members });
    }, `${name} saved.`);
    if (done) setEditing(null);
  };
  const edit = (g: LightGroup, members: Pick[], create: boolean) =>
    setEditing({ id: g.id, name: g.name, members, create, was: { name: g.name, members: g.created ? g.members.map(pickOf) : [] } });

  const joined = devices.filter((d) => d.status === 'joined');
  const setMembers = (g: LightGroup, members: Pick[], ok: string) => call(() => api('PUT', `/api/groups/${g.id}/members`, { members }), ok);
  return (
    <div className="card card-body mb-3">
      <div className="line">
        <h2 style={{ marginRight: 'auto' }}>Light groups</h2>
        <button className="btn btn-primary btn-sm" onClick={() => setEditing({ name: '', members: [], create: true })}>
          New group
        </button>
      </div>
      <p className="muted">A group switches several lights, or the channels of a switch, with one Zigbee message, so they change together. Use it in actions and rules.</p>
      {message && <p className={message.error ? 'text-danger' : 'text-success'}>{message.text}</p>}
      {editing && (
        <div className="step">
          {editing.was && <strong>{editing.create ? `Create ${editing.was.name}` : `Edit ${editing.was.name}`}</strong>}
          <label>
            Name
            <input className="form-control form-control-sm" value={editing.name} maxLength={60} onChange={(e) => setEditing({ ...editing, name: e.target.value })} />
          </label>
          <p className="muted small">Devices in the group (only devices that have moved can be chosen):</p>
          {lights.length === 0 && <p className="muted small">No lights or switches have joined yet.</p>}
          {byRoom(lights).map(([room, list]) => (
            <fieldset key={room} className="mb-2">
              <legend className="small fw-semibold mb-1">{room}</legend>
              {list.map((d) => (
                <label key={keyOf(choicePick(d))} className="line">
                  <input
                    className="form-check-input"
                    type="checkbox"
                    disabled={d.status !== 'joined'}
                    checked={editing.members.some((m) => isChoice(m, d))}
                    onChange={(e) =>
                      setEditing({ ...editing, members: e.target.checked ? [...editing.members, choicePick(d)] : editing.members.filter((m) => !isChoice(m, d)) })
                    }
                  />
                  <Icon name={d.icon ?? 'lightbulb'} />
                  <ItemLink kind="device" id={d.ieee}>
                    {choiceLabel(d)}
                  </ItemLink>
                  {d.status !== 'joined' && <span className="muted"> (not moved yet)</span>}
                </label>
              ))}
            </fieldset>
          ))}
          <div className="line">
            <button className="btn btn-primary btn-sm" disabled={editing.members.length === 0 || editing.name.trim() === ''} onClick={() => void save()}>
              {editing.create ? 'Create the group' : 'Save'}
            </button>
            <button className="btn btn-outline-secondary btn-sm" onClick={() => setEditing(null)}>Cancel</button>
          </div>
        </div>
      )}
      {groups && groups.length === 0 && <p className="muted">No groups yet.</p>}
      <RoomSections
        page="light-groups"
        open={(g) => focus === String(g.id)}
        className="list"
        items={groups ?? []}
        rooms={rooms}
        roomsOf={(g) => membership?.groups?.[String(g.id)] ?? []}
        render={(g, inRooms) => {
          const plannedReady = g.plannedMembers.length > 0 && g.plannedMembers.every((m) => joined.some((d) => d.ieee === m.ieee));
          return (
            <div className={`card${focus === String(g.id) ? ' highlight' : ''}`} key={g.id} id={`group-${g.id}`}>
              <strong>
                <span className="device-icon">
                  <Icon name="light_group" />
                </span>
                {g.name}
              </strong>{' '}
              <GroupLightState words={g.light} />
              <ItemRooms ids={inRooms} rooms={rooms} />
              {g.created ? (
                <span className="line small">
                  {g.members.length === 0 && <span className="muted">no devices</span>}
                  {g.members.map((m) => (
                    <span key={`${m.ieee}/${m.endpoint}`} className="badge rounded-pill text-bg-light border d-inline-flex align-items-center gap-1">
                      <ItemLink kind="device" id={m.ieee}>
                        {choiceLabel({ name: m.name ?? m.ieee, channelName: m.channelName })}
                      </ItemLink>
                      <button
                        className="btn btn-link btn-sm p-0 text-secondary"
                        aria-label={`Remove ${choiceLabel({ name: m.name ?? m.ieee, channelName: m.channelName })} from ${g.name}`}
                        title="Remove from the group"
                        onClick={() => {
                          const label = choiceLabel({ name: m.name ?? m.ieee, channelName: m.channelName });
                          if (window.confirm(`Remove ${label} from ${g.name}? It stays in SynBee and can still be switched on its own.`)) {
                            void setMembers(
                              g,
                              g.members.filter((x) => !(x.ieee === m.ieee && x.endpoint === m.endpoint)).map(pickOf),
                              `${label} removed from ${g.name}.`,
                            );
                          }
                        }}
                      >
                        ✕
                      </button>
                    </span>
                  ))}
                  {lights.some((d) => d.status === 'joined' && !g.members.some((m) => isChoice(m, d))) && (
                    <select
                      className="form-select form-select-sm"
                      style={{ width: 'auto' }}
                      aria-label={`Add a light or switch to ${g.name}`}
                      value=""
                      onChange={(e) => {
                        const d = lights.find((x) => keyOf(choicePick(x)) === e.target.value);
                        if (d) void setMembers(g, [...g.members.map(pickOf), choicePick(d)], `${choiceLabel(d)} added to ${g.name}.`);
                      }}
                    >
                      <option value="">Add a light or switch…</option>
                      {byRoom(lights.filter((d) => d.status === 'joined' && !g.members.some((m) => isChoice(m, d)))).map(([room, list]) => (
                        <optgroup key={room} label={room}>
                          {list.map((d) => (
                            <option key={keyOf(choicePick(d))} value={keyOf(choicePick(d))}>
                              {choiceLabel(d)}
                            </option>
                          ))}
                        </optgroup>
                      ))}
                    </select>
                  )}
                </span>
              ) : (
                <span className="badge rounded-pill text-bg-warning">not created yet</span>
              )}
              {g.note && !g.created && <span className="muted small">{g.note}</span>}
              {!g.created && g.plannedMembers.length > 0 && (
                <span className="line small">
                  Likely:{' '}
                  {g.plannedMembers.map((m) => (
                    <ItemLink key={m.ieee} kind="device" id={m.ieee}>
                      {m.name ?? m.ieee}
                    </ItemLink>
                  ))}
                </span>
              )}
              {g.created && g.properties.length > 0 && (
                <div className="group-controls">
                  {g.properties
                    .filter((p) => p.writable)
                    .map((p) => {
                      const ui = featureUI(p);
                      // Only members that have a setting take it; on/off goes to all of them.
                      const takers = g.members.filter((m) => m.controls?.includes(p.property));
                      return (
                        <div className="line" key={p.property}>
                          <span className="small muted" style={{ minWidth: '6rem' }}>
                            {featureFor(p).label}
                          </span>
                          <ui.Control prop={p} value={undefined} onSend={(values) => void call(() => api('POST', `/api/groups/${g.id}/command`, withLightOn(g.properties, values)))} />
                          <span className="small muted">
                            {takers.length === g.members.length ? 'all' : takers.map((m) => choiceLabel({ name: m.name ?? m.ieee, channelName: m.channelName })).join(', ')}
                          </span>
                        </div>
                      );
                    })}
                </div>
              )}
              {!g.created && plannedReady && <span className="text-success small">All its likely bulbs have moved: it can be created now.</span>}
              <div className="line">
                {g.created ? (
                  <button className="btn btn-outline-secondary btn-sm" aria-label={`Edit ${g.name}`} onClick={() => edit(g, g.members.map(pickOf), false)}>
                    Edit
                  </button>
                ) : (
                  <button
                    className="btn btn-primary btn-sm"
                    onClick={() => edit(g, g.plannedMembers.filter((m) => joined.some((d) => d.ieee === m.ieee)).map((m) => ({ ieee: m.ieee })), true)}
                  >
                    Create…
                  </button>
                )}
                <button className="btn btn-outline-secondary btn-sm" onClick={() => void confirmDelete('group', g.id, g.name).then((ok) => ok && call(() => api('DELETE', `/api/groups/${g.id}`)))}>Delete</button>
              </div>
            </div>
          );
        }}
      />
    </div>
  );
}
