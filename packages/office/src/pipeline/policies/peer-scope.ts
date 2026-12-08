/** The most changed files a scoped review's instruction lists. */
const LISTED = 20;

/** What a reviewer asked by path (`policies.review.paths`) reviews: the files of its role's paths, and only those. */
export function pathScope(role: string, files: readonly string[]): string {
  const more = files.length > LISTED ? `, and ${files.length - LISTED} more` : "";
  return `You are asked as its ${role} reviewer, for the files it changes under the paths policies.review.paths gives your role: ${files.slice(0, LISTED).join(", ")}${more}. Review those files only and give your verdict on them; leave the rest to its other reviewers.`;
}
