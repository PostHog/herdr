const prKey = (pr) => `${pr.repo}#${pr.number}`;

const longestFirst = (a, b) => b.prefix.length - a.prefix.length;

export function projectOf(group, { projects, projectByPr }) {
  const prs = group.members.map((member) => member.pr);
  const moved = prs.find((pr) => projectByPr[prKey(pr)] !== undefined);
  if (moved) return projects.find((project) => project.id === projectByPr[prKey(moved)]) ?? null;
  return projects.filter((project) => project.prefix && prs.some((pr) => pr.headRef?.startsWith(project.prefix))).sort(longestFirst)[0] ?? null;
}

export function splitByProject(groups, state) {
  const byProject = new Map(state.projects.map((project) => [project, []]));
  const loose = [];
  for (const group of groups) (byProject.get(projectOf(group, state)) ?? loose).push(group);
  return { projects: [...byProject].map(([project, own]) => ({ project, groups: own })), loose };
}

export function moveToProject(state, prs, projectId) {
  for (const pr of prs) state.projectByPr[prKey(pr)] = projectId;
}

export function saveProject(state, project) {
  const index = state.projects.findIndex((item) => item.id === project.id);
  if (index === -1) state.projects.push(project);
  else state.projects[index] = project;
}

export function removeProject(state, id) {
  state.projects = state.projects.filter((project) => project.id !== id);
  state.projectByPr = Object.fromEntries(Object.entries(state.projectByPr).filter(([, projectId]) => projectId !== id));
}
