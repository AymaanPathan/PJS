/** Demo mode's practice people, as GET /api/demo/people answers them (backend routes/demo.ts). */
import type { Role } from "../data/roles.js";

export interface DemoPerson { username: string; displayName: string; role: Role; warehouse: string | null }

export interface DemoPeople {
  people: DemoPerson[];
  /** When the practice data was last loaded in full; null while it never was. */
  loadedAt: string | null;
}
