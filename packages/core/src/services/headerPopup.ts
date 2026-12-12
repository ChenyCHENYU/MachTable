import { openAnchoredDialog } from "../lib/anchoredDialog";
import { createSelectControl, type SelectControl, type SelectControlOptions } from "../lib/selectControl";
import type { Column } from "./column";

/** @internal Both header tools own their dialog and any portalled child selects. */
export abstract class HeaderPopup {
  protected panel: HTMLElement | null = null;
  protected standaloneAnchor: HTMLElement | null = null;
  private anchor: HTMLElement | null = null;
  private detach?: (restoreFocus?: boolean) => void;
  private controls: SelectControl[] = [];

  protected abstract open(column: Column, anchor: HTMLElement): void;

  toggle(column: Column, anchor: HTMLElement): void {
    const wasOpen = this.anchor === anchor;
    this.close();
    if (!wasOpen) this.open(column, anchor);
  }

  protected select(options: SelectControlOptions): SelectControl {
    const control = createSelectControl(options);
    this.controls.push(control);
    return control;
  }

  protected mount(panel: HTMLElement, anchor: HTMLElement, root: HTMLElement): void {
    this.panel = panel;
    this.anchor = anchor;
    this.detach = openAnchoredDialog(panel, anchor, root,
      focus => this.close(focus), target => this.controls.some(control => control.contains(target)),
      () => this.controls.some(control => control.close(true)), anchor !== this.standaloneAnchor);
    panel.querySelector<HTMLElement>("button, input")?.focus({ preventScroll: true });
  }

  protected clearControls(): void {
    for (const control of this.controls) control.destroy();
    this.controls.length = 0;
  }

  close(restoreFocus = false): void {
    this.clearControls();
    this.standaloneAnchor?.remove();
    this.standaloneAnchor = this.panel = this.anchor = null;
    const detach = this.detach;
    this.detach = undefined;
    detach?.(restoreFocus);
  }

  destroy(): void {
    this.close();
  }
}
