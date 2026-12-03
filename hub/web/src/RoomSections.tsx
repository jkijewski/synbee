import { useEffect, useState } from 'react';
import { api, type Room } from './api';
import { Icon } from './Icons';
import { ItemLink } from './Related';
import { roomColors, RoomPhoto, roomStyle } from './roomStyle';

// Lists actions, automations or light groups grouped by room, like the device list (0012). Each room's part folds,
// and each page remembers its folded rooms in this browser. They have no room of their own: an item is under every
// room of the devices it uses, and under "Not assigned" when it uses none.

export interface Membership {
  actions: Record<string, number[]>;
  rules: Record<string, number[]>;
  groups?: Record<string, number[]>;
}

export function useRooms(refresh?: unknown): { rooms: Room[]; membership: Membership | null } {
  const [rooms, setRooms] = useState<Room[]>([]);
  const [membership, setMembership] = useState<Membership | null>(null);
  useEffect(() => {
    api<Room[]>('GET', '/api/rooms').then(setRooms, () => undefined);
    api<Membership>('GET', '/api/rooms/membership').then(setMembership, () => undefined);
  }, [refresh]);
  return { rooms, membership };
}

/** The rooms an action or automation is in, as linked chips, when there is more than one. */
export function ItemRooms({ ids, rooms }: { ids: number[]; rooms: Room[] }) {
  if (ids.length < 2) return null;
  const colors = roomColors(rooms);
  return (
    <span className="room-chips">
      {ids.map((id) => (
        <ItemLink key={id} kind="room" id={id}>
          <span className="badge rounded-pill room-chip" style={roomStyle(colors.get(id))}>
            {rooms.find((r) => r.id === id)?.name ?? id}
          </span>
        </ItemLink>
      ))}
    </span>
  );
}

/** Which room sections are folded on one page, kept in this browser between visits. */
export function useFolded(page: string): { folded: (key: string) => boolean; toggle: (key: string) => void; unfold: (key: string) => void } {
  const storageKey = `synbee.folded.${page}`;
  const [keys, setKeys] = useState<Set<string>>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(storageKey) ?? '[]') as unknown;
      return new Set(Array.isArray(saved) ? saved.map(String) : []);
    } catch {
      return new Set();
    }
  });
  const change = (key: string, fold: (was: boolean) => boolean) =>
    setKeys((old) => {
      if (fold(old.has(key)) === old.has(key)) return old;
      const next = new Set(old);
      if (!next.delete(key)) next.add(key);
      try {
        localStorage.setItem(storageKey, JSON.stringify([...next]));
      } catch {
        // Private windows may refuse storage; folding still works until the page is left.
      }
      return next;
    });
  return { folded: (key) => keys.has(key), toggle: (key) => change(key, (was) => !was), unfold: (key) => change(key, () => false) };
}

/**
 * One room's part of a list, with a heading that folds it. Folded, only the heading shows, with how many items are
 * in it. `room` null is "Not assigned".
 */
export function RoomSection({
  room,
  color,
  count,
  folded,
  onToggle,
  children,
}: {
  room: Room | null;
  color?: string;
  count: number;
  folded: boolean;
  onToggle: () => void;
  children: React.ReactNode;
}) {
  const name = room?.name ?? 'Not assigned';
  return (
    <section className={`room-section${folded ? ' folded' : ''}`} style={room ? roomStyle(color) : undefined}>
      {/* The whole heading folds, except the room's name, which still opens the room. */}
      <h3 className="line fold-heading" onClick={(e) => !(e.target as HTMLElement).closest('a') && onToggle()}>
        <button type="button" className="fold-toggle" aria-expanded={!folded} aria-label={`${folded ? 'Unfold' : 'Fold'} ${name}`} onClick={(e) => (e.stopPropagation(), onToggle())}>
          <Icon name={folded ? 'chevron_right' : 'expand_more'} />
        </button>
        {room && <RoomPhoto room={room} />}
        <Icon name={room?.icon ?? 'help_center'} />
        {room ? (
          <ItemLink kind="room" id={room.id}>
            {room.name}
          </ItemLink>
        ) : (
          name
        )}
        {folded && <span className="muted small">({count})</span>}
      </h3>
      {!folded && children}
    </section>
  );
}

export function RoomSections<T extends { id?: number }>({
  page,
  items,
  rooms,
  roomsOf,
  render,
  open,
  className = 'grid',
}: {
  /** Names the page, so each page remembers its own folded rooms. */
  page: string;
  items: T[];
  rooms: Room[];
  roomsOf: (item: T) => number[];
  render: (item: T, inRooms: number[]) => React.ReactNode;
  /** Items whose room is unfolded when they appear, such as the one a link points to. */
  open?: (item: T) => boolean;
  className?: string;
}) {
  const { folded, toggle, unfold } = useFolded(page);
  const sections: Array<{ room: Room | null; key: string; list: T[] }> = rooms.map((room) => ({ room, key: String(room.id), list: items.filter((i) => roomsOf(i).includes(room.id)) }));
  sections.push({ room: null, key: 'none', list: items.filter((i) => roomsOf(i).length === 0) });
  const toOpen = open ? sections.filter((s) => s.list.some(open)).map((s) => s.key).join() : '';
  useEffect(() => {
    for (const key of toOpen.split(',')) if (key) unfold(key);
  }, [toOpen]);
  const colors = roomColors(rooms);
  return (
    <>
      {sections
        .filter((s) => s.list.length > 0)
        .map(({ room, key, list }) => (
            <RoomSection
              key={key}
              room={room}
              color={room ? colors.get(room.id) : undefined}
              count={list.length}
              folded={folded(key)}
              onToggle={() => toggle(key)}
            >
              <div className={className}>{list.map((i) => render(i, room ? roomsOf(i) : []))}</div>
            </RoomSection>
          ))}
    </>
  );
}
