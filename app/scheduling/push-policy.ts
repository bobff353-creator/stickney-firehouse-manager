export const departmentId = "14a76771-4c24-481b-8def-e6cce005c17b";
export const pushPolicyKey = "schedule-push-required:" + departmentId;
export function appliesToSchedule(
  department: string,
  grants: readonly string[],
) {
  return (
    department === departmentId &&
    (grants.includes("scheduling.view") || grants.includes("scheduling.manage"))
  );
}
