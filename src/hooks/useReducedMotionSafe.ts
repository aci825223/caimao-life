import { useReducedMotion } from 'react-native-reanimated';

/** Boolean wrapper around Reanimated's useReducedMotion (null → false). */
export function useReducedMotionSafe(): boolean {
  return Boolean(useReducedMotion());
}
