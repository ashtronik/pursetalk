import "react";

declare module "react" {
  /** Our own CSS values, such as --s for the size of the clock. */
  interface CSSProperties {
    [name: `--${string}`]: string | number | undefined;
  }
}
