/** Whether the value is a path that stays on the host it is appended to. */
export function isPath(value: string): boolean {
  return /^\/(?!\/)[^\\]*$/.test(value);
}
