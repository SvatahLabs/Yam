export const UNACQUIRED: RegExp;
export const MAX_ATTEMPTS: number;
export function decide(run: {
  attempt: number;
  jobs: { name: string; conclusion: string | null; messages: string[] }[];
}): { rerun: boolean; why: string };
