/** Informational assumptions, not registration rules or authoritative shift history. */
export const entryTimingConfig = {
  timezone: "Asia/Gaza",
  provisional: true,
  // User confirmed on 2026-10-21: legacy wall times are Asia/Gaza and
  // entered_at is original entry, with these provisional historical shift hours.
  legacy: {
    confirmed: true,
    timezone: "Asia/Gaza",
    shiftAliases: [
      { recorded: "Morning", canonical: "Morning Shift" },
      { recorded: "Evening", canonical: "Evening Shift" },
    ],
  },
  shifts: [
    { name: "Morning Shift", start: "06:00", end: "14:00" },
    { name: "Evening Shift", start: "14:00", end: "22:00" },
  ],
};
