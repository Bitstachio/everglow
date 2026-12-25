const types = new Map([
  ["Feature", "feat"],
  ["Improvement", "feat"],
  ["Bug", "fix"],
  ["Chore", "chore"],
]);
const areas = new Map([
  ["API", "api"],
  ["Mobile", "mobile"],
  ["Infra", "repo"],
]);

const MAX_SLUG = 40;

const slugOf = (title: string) =>
  title
    .normalize("NFD")
    .replace(/[\u0300-\u036f'’]/g, "")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .reduce((slug, word) => (slug.length + word.length < MAX_SLUG ? `${slug}-${word}` : slug.padEnd(MAX_SLUG)), "")
    .trim();

type BranchSource = { key: string; title: string; type: { name: string }; area: { name: string } };

/**
 * The branch an issue's work goes on, named as Everglow's .context/git-branch-names.md says. Null when that can't be
 * told: work on the API and the phone app goes on two branches, and the team may rename a type or an area.
 */
export const branchNameOf = ({ key, title, type, area }: BranchSource): string | null => {
  const [prefix, scope] = [types.get(type.name), areas.get(area.name)];
  return prefix && scope ? `${prefix}/${scope}/${key.toLowerCase()}${slugOf(title)}` : null;
};
