// Badge class for a `test_results.status` value (passed/failed/flaky/skipped).
// Used by the page of a run.
export function statusBadgeClass(status: string): string {
  switch (status) {
    case 'passed': return 'badge-green';
    case 'failed': return 'badge-red';
    case 'flaky': return 'badge-orange';
    case 'skipped': return 'badge-gray';
    default: return 'badge-gray';
  }
}
