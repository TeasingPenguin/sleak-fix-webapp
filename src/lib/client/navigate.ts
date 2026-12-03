/**
 * Goes to another page of the app with a full page load rather than a soft one.
 *
 * Used whenever who is signed in has just changed. A soft navigation keeps
 * everything the last pages loaded in memory; a real one throws it away, so
 * the next person on this device can never be shown a flash of the last
 * person's jobs.
 */
export function leaveFor(path: string): void {
  window.location.assign(path);
}
