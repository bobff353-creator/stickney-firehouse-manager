type AvailabilityRevision = {
  id: string;
  status: string;
  allDay: number;
  startTime: string;
  endTime: string;
  note: string;
  updatedAt: string;
};

export function availabilitySnapshot(row: AvailabilityRevision | undefined) {
  if (!row) return null;
  return [row.id, row.status, row.allDay, row.startTime, row.endTime, row.note, row.updatedAt];
}

export function isAvailabilitySnapshot(value: unknown): value is ReturnType<typeof availabilitySnapshot> {
  return value === null || (
    Array.isArray(value) && value.length === 7 &&
    value.every((field, index) => index === 2 ? field === 0 || field === 1 : typeof field === "string" && field.length <= 300)
  );
}
