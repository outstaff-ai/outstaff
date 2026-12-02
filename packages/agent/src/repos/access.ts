import {
  envSecretSource,
  PEER_REVIEW_KINDS,
  PortError,
  profileAllowsWrite,
  type GitMode,
  type Profile,
  type SecretSource,
} from "@outstaff/core";

/**
 * The most a person's role profile lets them do with a repository. `readonly` gets read tokens even where the grant
 * says write; the other profiles follow the grant (the policy's path rules still limit what a docs role may edit).
 */
export function cappedAccess(grant: GitMode, profile: Profile): GitMode {
  return grant === "write" && profileAllowsWrite(profile) ? "write" : "read";
}

/** What a peer review round's credential commands say when they hand out read-only credentials over a write grant. */
export const REVIEW_READ_ONLY =
  "ost: this round reviews a teammate's pull request, so its credentials are read-only, whatever your grant: a push is refused. Do not change the branch under review; comment and give your verdict with ost pr review, and the author makes the changes.\n";

/**
 * The access credentials issued during a round of `kind` get. A peer review round reads only, whatever the grant
 * (decision 0030): its token cannot push, so the code host refuses the push itself. When that takes a write the grant
 * and profile give, `warn` is told why.
 */
export function roundAccess(
  grant: GitMode,
  profile: Profile,
  kind: string | undefined,
  warn?: (text: string) => void,
): GitMode {
  const usual = cappedAccess(grant, profile);
  if (!PEER_REVIEW_KINDS.includes(kind ?? "")) {
    return usual;
  }

  if (usual === "write") {
    warn?.(REVIEW_READ_ONLY);
  }

  return "read";
}

/**
 * Secrets for the git credential helper. git starts it from inside the agent's shell, where credential-looking
 * variables have been scrubbed, so it reads files only and never the environment. The one exception is
 * `OUTSTAFF_PERSON`, who the container acts as: it is not a secret, and the vcs adapter refuses to issue write
 * credentials without it.
 */
export function fileOnlySecrets(env: NodeJS.ProcessEnv): SecretSource {
  const dir = env["OUTSTAFF_SECRETS_DIR"] ?? "/run/secrets/outstaff";
  const files = envSecretSource({}, dir);
  const missing = (key: string) =>
    new PortError(
      "invalid",
      `Missing secret ${key}: secrets must be provided as files under ${dir}; env-only secrets are not visible to git's credential helper.`,
    );

  const get = (key: string) => (key === "OUTSTAFF_PERSON" ? env[key] || undefined : files.get(key));
  return {
    get,
    require(key) {
      const value = get(key);
      if (value === undefined) {
        throw missing(key);
      }

      return value;
    },
  };
}
