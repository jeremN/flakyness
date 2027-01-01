/**
 * The time zone of the reader. The server does not know it, so this is UTC
 * until the page runs in the browser. Create it while a component starts.
 */
export class TimeZone {
  name = $state('UTC');

  constructor() {
    $effect(() => {
      this.name = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
    });
  }
}
