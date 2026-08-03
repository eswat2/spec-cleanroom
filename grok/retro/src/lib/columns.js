/** Fixed application-wide columns (§3). Embedded into every board at creation. */
export const FIXED_COLUMNS = [
  { id: "went-well", title: "Went well" },
  { id: "to-improve", title: "To improve" },
  { id: "action-items", title: "Action items" },
];

export const COLUMN_IDS = new Set(FIXED_COLUMNS.map((c) => c.id));
