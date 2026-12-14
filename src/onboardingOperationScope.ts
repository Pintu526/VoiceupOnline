// A UI-operation lease, never an authentication token or authorization proof.
export function createOnboardingOperationScope() {
  let generation = 0;
  let current: object | null = null;
  return {
    begin(): object | null {
      if (current) return null;
      current = { generation };
      return current;
    },
    isCurrent(operation: object): boolean { return operation === current; },
    finish(operation: object): boolean {
      if (operation !== current) return false;
      current = null;
      return true;
    },
    invalidate(): void { generation += 1; current = null; }
  };
}
