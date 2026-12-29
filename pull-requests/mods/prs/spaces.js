const keyOf = (pr) => `${pr.repo}#${pr.number}`;

function spaceOfStack(keys, { movedToSpace, foundInSpace }, open) {
  const moved = keys.find((key) => movedToSpace[key] === null || open.has(movedToSpace[key]));
  if (moved) return movedToSpace[moved];
  const found = keys.find((key) => open.has(foundInSpace[key]));
  return found ? foundInSpace[found] : null;
}

export function spaceByPr(stacks, state, spaces) {
  const open = new Set(spaces.map((space) => space.id));
  const out = new Map();
  for (const stack of stacks) {
    const keys = stack.members.map((member) => keyOf(member.pr));
    const space = spaceOfStack(keys, state, open);
    for (const key of keys) out.set(key, space);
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

export function unsavedSpaces(stacks, state, found, spaces) {
  const open = new Set(spaces.map((space) => space.id));
  const unsaved = { movedToSpace: {}, foundInSpace: {} };
  const isMoved = (key) => state.movedToSpace[key] === null || open.has(state.movedToSpace[key]);
  const isFound = (key) => open.has(state.foundInSpace[key]);
  for (const stack of stacks) {
    const keys = stack.members.map((member) => keyOf(member.pr));
    const moved = keys.find(isMoved);
    if (moved) for (const key of keys) if (!isMoved(key)) unsaved.movedToSpace[key] = state.movedToSpace[moved];
    const known = keys.filter((key) => !isFound(key) && open.has(found[key]));
    for (const key of known) unsaved.foundInSpace[key] = found[key];
    const spaceOf = (key) => (isFound(key) ? state.foundInSpace[key] : unsaved.foundInSpace[key]);
    const stackSpace = spaceOf(keys.find(spaceOf));
    if (stackSpace) for (const key of keys) if (!spaceOf(key)) unsaved.foundInSpace[key] = stackSpace;
  }
  return unsaved;
}

export async function findSpace(pr, { namedTab, byAgent, spacesOnBranch }) {
  if (namedTab) return namedTab;
  if (byAgent[keyOf(pr)]) return byAgent[keyOf(pr)];
  const onBranch = await spacesOnBranch(pr);
  return onBranch.length === 1 ? onBranch[0].id : null;
}
