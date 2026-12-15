export type ViewerKind = 'note' | 'photo' | 'document';

export interface ScreenRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface ViewerRequest {
  kind: ViewerKind;
  id: string;
  originRect: ScreenRect | null;
  openedAt: number;
}
