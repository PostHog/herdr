const keyOf = (pr) => `${pr.repo}#${pr.number}`;

function savedForStack(keys, saved, isValid) {
  const key = keys.find((candidate) => isValid(saved[candidate]));
  return key && saved[key];
}

function spaceOfStack(keys, { movedToSpace, foundInSpace }, open) {
  const isOpen = (id) => open.has(id);
  const moved = savedForStack(keys, movedToSpace, (id) => id === null || isOpen(id));
  const found = savedForStack(keys, foundInSpace, isOpen);
  return { moved, found, shown: (moved === undefined ? found : moved) ?? null };
}

export function spaceByPr(stacks, state, spaces) {
  const open = new Set(spaces.map((space) => space.id));
  const out = new Map();
  for (const stack of stacks) {
    const keys = stack.members.map((member) => keyOf(member.pr));
    const { shown } = spaceOfStack(keys, state, open);
    for (const key of keys) out.set(key, shown);
  }
  return out;
}

export function orderBySpace(groups, spaces, bySpace) {
  const place = new Map(spaces.map((space, index) => [space.id, index]));
  const placeOf = (group) => place.get(bySpace.get(keyOf(group.members[0].pr))) ?? spaces.length;
  return [...groups].sort((a, b) => placeOf(a) - placeOf(b));
}

export function moveToSpace(state, prs, spaceId) {
  for (const pr of prs) state.movedToSpace[keyOf(pr)] = spaceId;
}

export function unsavedSpaces(stacks, state, discovered, spaces) {
  const open = new Set(spaces.map((space) => space.id));
  const unsaved = { movedToSpace: {}, foundInSpace: {} };
  for (const stack of stacks) {
    const keys = stack.members.map((member) => keyOf(member.pr));
    const saved = spaceOfStack(keys, state, open);
    const found = saved.found ?? savedForStack(keys, discovered, (id) => open.has(id));
    for (const key of keys) {
      if (saved.moved !== undefined && state.movedToSpace[key] !== saved.moved) unsaved.movedToSpace[key] = saved.moved;
      if (found && state.foundInSpace[key] !== found) unsaved.foundInSpace[key] = found;
    }
  }
  return unsaved;
}

export async function findSpace(pr, { namedTab, byAgent, spacesOnBranch }) {
  if (namedTab) return namedTab;
  if (byAgent[keyOf(pr)]) return byAgent[keyOf(pr)];
  const onBranch = await spacesOnBranch(pr);
  return onBranch.length === 1 ? onBranch[0].id : null;
}
