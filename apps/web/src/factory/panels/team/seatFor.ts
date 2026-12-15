import type { FactoryRosterRole, FactoryRosterSeat } from "@t3tools/contracts";

export const seatFor = (
  role: FactoryRosterRole,
  roster: ReadonlyArray<FactoryRosterSeat>,
): ReadonlyArray<FactoryRosterSeat> => roster.filter((seat) => seat.role === role);
