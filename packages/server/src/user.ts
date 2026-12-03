/** A person who reads or writes in a review, as a sign-in provider identifies them. */
export interface User {
  id: string;
  name: string;
  email?: string;
}
