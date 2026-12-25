// Minimal React and react-icons declarations: @types/react was not available in the build
// environment. Application logic is fully checked; JSX attributes are loosely typed.
// To use the official types, add @types/react and @types/react-dom and delete this file.
declare module 'react' {
  export type ReactNode = unknown;
  export type Dispatch<A> = (value: A) => void;
  export type SetState<S> = S | ((prev: S) => S);
  export function useState<S>(initial: S | (() => S)): [S, Dispatch<SetState<S>>];
  export function useState<S = undefined>(): [S | undefined, Dispatch<SetState<S | undefined>>];
  export function useEffect(effect: () => void | (() => void), deps?: readonly unknown[]): void;
  export function useMemo<T>(factory: () => T, deps: readonly unknown[]): T;
  export function useRef<T>(initial: T): { current: T };
  export function useCallback<T extends (...args: never[]) => unknown>(fn: T, deps: readonly unknown[]): T;
}
declare module 'react/jsx-runtime' {
  export namespace JSX {
    type Element = any;
    interface IntrinsicElements { [name: string]: any }
    interface IntrinsicAttributes { key?: string | number }
    interface ElementChildrenAttribute { children: unknown }
  }
  export const jsx: unknown; export const jsxs: unknown; export const Fragment: unknown;
}
declare module 'react-dom/client' {
  export function createRoot(el: Element): { render(node: unknown): void };
}
declare module 'react-icons/lu' {
  type Icon = (props: { size?: number; className?: string; 'aria-hidden'?: boolean }) => any;
  export const LuActivity: Icon, LuTarget: Icon, LuTrophy: Icon, LuMessageSquare: Icon, LuSparkles: Icon, LuSun: Icon, LuMoon: Icon,
    LuUser: Icon, LuWifi: Icon, LuWifiOff: Icon, LuRefreshCw: Icon, LuSend: Icon, LuMic: Icon, LuBell: Icon, LuBellOff: Icon, LuLock: Icon, LuX: Icon, LuShield: Icon, LuLogOut: Icon;
}
