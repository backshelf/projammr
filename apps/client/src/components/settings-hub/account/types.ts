/** What the Account page reads off the signed-in session's user. */
export type AccountUser = {
  name: string;
  email: string;
  emailVerified: boolean;
  image?: string | null;
};
