export type Platform = "Windows" | "Linux" | "Mac";
export type Focus = "open" | "control" | "text";
/** 画面が使う行。Rustの `Row` と同じ名前。 */
export type Row = { id: string; scopes: string[]; keys: { key: string }[] };
/** 渡せない一打なら null。 */
export function chord(event: KeyboardEvent, platform: Platform): string | null;
/** 渡された場面だけを手前から探し、番号を返す。 */
export function find(
  all: readonly Row[],
  key: string | null,
  scopes: readonly string[],
  focus: Focus,
  platform: Platform,
  delegate?: boolean,
): string | null;
export function focus(element: Element | null): Focus;
export function label(key: string, platform: Platform): string;
