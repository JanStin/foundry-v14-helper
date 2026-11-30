// Узкие контракты публичного API; это не полные определения типов Foundry.
export type Data = Record<string, unknown>;
export interface DocumentApi {
  id: string;
  documentName: string;
  name?: string;
  hidden?: boolean;
  x?: number;
  y?: number;
  c?: number[];
  viewed?: boolean;
  parent: SceneApi;
  object?: PlaceableApi;
  sheet: SheetApi;
  toObject(): Data;
  update(data: Data): Promise<unknown>;
  canUserModify(user: unknown, action: string): boolean;
}
export interface CollectionApi {
  contents: DocumentApi[];
  get(id: string): DocumentApi | undefined;
}
export interface SceneApi {
  id: string;
  lights: CollectionApi;
  walls: CollectionApi;
  updateEmbeddedDocuments(type: string, updates: Data[]): Promise<unknown>;
}
export interface PlaceableApi {
  document: DocumentApi;
  isVisible: boolean;
  hover?: boolean;
  isPreview?: boolean;
  center: { x: number; y: number };
  control(options?: { releaseOthers?: boolean }): boolean;
}
export interface SheetApi {
  document: DocumentApi;
  form: HTMLFormElement | null;
  element: HTMLElement;
  rendered: boolean;
  render(options: Data): Promise<unknown>;
  close(): Promise<unknown>;
}
export interface FoundryRuntime {
  Hooks: {
    on(name: string, fn: (...args: never[]) => unknown): number;
    off(name: string, id: number): void;
    once(name: string, fn: () => void): number;
  };
  game: {
    ready: boolean;
    version: string;
    system?: { id: string };
    user: { isGM: boolean };
    settings: {
      register(namespace: string, key: string, options: Data): void;
      get(namespace: string, key: string): unknown;
      set(namespace: string, key: string, value: unknown): Promise<unknown>;
    };
    i18n: { localize(key: string): string; format(key: string, data: Data): string };
  };
  canvas: {
    ready: boolean;
    scene: SceneApi | null;
    app: { view: HTMLCanvasElement; screen: { width: number; height: number } };
    stage: { worldTransform: { apply(point: { x: number; y: number }): { x: number; y: number } } };
    lighting: { active: boolean; placeables: PlaceableApi[]; activate(): unknown };
    walls: { active: boolean; controlled: PlaceableApi[]; activate(): unknown };
  } | null;
  foundry: {
    applications: {
      sheets: { WallConfig: new (options: Data) => SheetApi };
      ux: { FormDataExtended: new (form: HTMLFormElement) => { object: Data } };
    };
    utils: { getProperty(data: object, path: string): unknown };
  };
  ui: { notifications: { error(message: string): unknown; warn(message: string): unknown } };
}
export const runtime = (): FoundryRuntime => globalThis as unknown as FoundryRuntime;
export const MODULE_ID = "foundry-v14-helper";
export const localize = (key: string): string => runtime().game.i18n.localize(`FVH.${key}`);

export function notifyError(error: unknown): void {
  console.error(`${MODULE_ID}:`, error);
  runtime().ui.notifications.error(`${localize("Error")}: ${error instanceof Error ? error.message : String(error)}`);
}
