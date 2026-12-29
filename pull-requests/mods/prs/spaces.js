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

export function splitBySpace(groups, spaces, bySpace) {
  const spaceOf = (group) => bySpace.get(keyOf(group.members[0].pr)) ?? null;
  return {
    spaces: spaces.map((space) => ({ space, groups: groups.filter((group) => spaceOf(group) === space.id) })).filter((item) => item.groups.length),
    loose: groups.filter((group) => !spaceOf(group)),
  };
}

export function moveToSpace(state, prs, spaceId) {
  for (const pr of prs) state.movedToSpace[keyOf(pr)] = spaceId;
}

export function newlyFound(state, found, spaces) {
  const open = new Set(spaces.map((space) => space.id));
  return Object.entries(found).filter(([key, id]) => open.has(id) && !open.has(state.foundInSpace[key]));
}

export function findSpace(pr, { namedTab, byAgent, spaces }) {
  if (namedTab) return namedTab;
  if (byAgent[keyOf(pr)]) return byAgent[keyOf(pr)];
  if (!pr.headRef || pr.headRef === pr.baseRef || ["main", "master"].includes(pr.headRef)) return null;
  const onBranch = spaces.filter((space) => space.branch === pr.headRef);
  return onBranch.length === 1 ? onBranch[0].id : null;
}
