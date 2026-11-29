export function lightState(hidden: boolean | undefined): { enabled: boolean; nextHidden: boolean } {
  return { enabled: !hidden, nextHidden: !hidden };
}
