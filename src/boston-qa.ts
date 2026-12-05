export type BostonQaRole = 'organizer' | 'vendor' | 'visitor-0';

type BostonQaCredentials = {
  emails: Record<BostonQaRole, string>;
  password: string;
};

export const bostonQaCredentials: BostonQaCredentials | undefined = undefined;
