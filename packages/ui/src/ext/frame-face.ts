/**
 * 8.4.0: the standard edition has no face widget (frame-face.ts and the face files are J/A only, see
 * scripts/edition.mjs). A `<div data-face>` stays an empty box and `bsa.ui.face` does nothing.
 */
type Faces = { mount(box: HTMLElement): void; update(id: string, state: unknown): void };

export const createFaces: (o: { nonce: string; runtimeDir: string; own: WeakSet<Element> }) => Faces = () => ({
  mount: () => undefined,
  update: () => undefined,
});
